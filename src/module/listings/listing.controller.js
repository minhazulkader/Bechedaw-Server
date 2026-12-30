const Listing = require('./listing.model');
const ApiError = require('../../utils/ApiError');
const notify = require('../../utils/notify');
const { emitToAdminsAndUsers, emitPublic } = require('../../utils/realtime');

const esc = (s) => String(s).replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
const OBJECT_ID_RE = /^[0-9a-fA-F]{24}$/;
const inStockClause = { $or: [{ stock: { $gt: 0 } }, { stock: { $exists: false } }] };

const normStock = (v, min = 1, fallback = 1) => {
  const n = Math.floor(Number(v));
  if (!Number.isFinite(n)) return fallback;
  return Math.max(min, Math.min(10000, n));
};

function slugify(title) {
  return (
    String(title || '')
      .toLowerCase()
      .normalize('NFKD')
      .replace(/[^\w\s-]/g, '')
      .trim()
      .replace(/[\s_-]+/g, '-')
      .replace(/^-+|-+$/g, '')
      .slice(0, 100) || 'item'
  );
}

async function uniqueSlug(title, excludeId) {
  const base = slugify(title);
  let candidate = base;
  let i = 2;
  while (
    await Listing.exists(
      excludeId ? { slug: candidate, _id: { $ne: excludeId } } : { slug: candidate }
    )
  ) {
    candidate = `${base}-${i}`;
    i += 1;
    if (i > 50) {
      candidate = `${base}-${Date.now().toString(36).slice(-5)}`;
      break;
    }
  }
  return candidate;
}

function withSlug(doc) {
  if (!doc) return doc;
  const obj = typeof doc.toObject === 'function' ? doc.toObject() : { ...doc };
  if (!obj.slug) obj.slug = slugify(obj.title);
  return obj;
}

async function findByIdOrSlug(param) {
  const val = String(param || '').trim();
  if (!val) return null;
  if (OBJECT_ID_RE.test(val)) {
    return Listing.findById(val)
      .populate('category', 'name icon')
      .populate('seller', 'name businessName image phone')
      .lean();
  }
  const bySlug = await Listing.findOne({ slug: val.toLowerCase() })
    .populate('category', 'name icon')
    .populate('seller', 'name businessName image phone')
    .lean();
  if (bySlug) return bySlug;

  // Backward-compatible read-only fallback for legacy documents without a stored slug.
  const targetSlug = slugify(val);
  const candidates = await Listing.find({
    status: { $in: ['approved', 'sold', 'pending', 'rejected'] },
  })
    .populate('category', 'name icon')
    .populate('seller', 'name businessName image phone')
    .sort({ createdAt: 1 })
    .limit(200)
    .lean();
  return candidates.find((c) => slugify(c.title) === targetSlug) || null;
}

exports.publicList = async (req, res, next) => {
  try {
    const {
      search = '',
      category,
      condition,
      location,
      minPrice,
      maxPrice,
      sort = 'newest',
      page = 1,
      limit = 12,
    } = req.query;
    const q = { status: 'approved', ...inStockClause };
    if (search) {
      q.$and = [
        { $or: [{ title: new RegExp(esc(search), 'i') }, { description: new RegExp(esc(search), 'i') }] },
      ];
    }
    if (category && category !== 'all') {
      if (!OBJECT_ID_RE.test(String(category))) {
        return res.json({
          success: true,
          data: [],
          pagination: { page: Math.max(1, Number(page) || 1), totalPages: 1, totalResults: 0, pageSize: Math.min(60, Math.max(1, Number(limit) || 12)) },
        });
      }
      q.category = category;
    }
    if (condition && condition !== 'all') q.condition = condition;
    if (location && location !== 'all') q.location = new RegExp(esc(location), 'i');
    if (minPrice || maxPrice) {
      q.price = {};
      if (minPrice) q.price.$gte = Number(minPrice);
      if (maxPrice) q.price.$lte = Number(maxPrice);
    }
    const sorts = {
      'price-asc': { price: 1 },
      'price-desc': { price: -1 },
      popular: { views: -1 },
      newest: { createdAt: -1 },
    };
    const lim = Math.min(60, Math.max(1, Number(limit) || 12));
    const pg = Math.max(1, Number(page) || 1);

    // Run count and query in parallel to reduce Browse latency.
    const [total, rawData] = await Promise.all([
      Listing.countDocuments(q),
      Listing.find(q)
        .populate('category', 'name icon')
        .populate('seller', 'name businessName image')
        .sort(sorts[sort] || sorts.newest)
        .skip((pg - 1) * lim)
        .limit(lim)
        .lean(),
    ]);

    res.json({
      success: true,
      data: rawData.map(withSlug),
      pagination: { page: pg, totalPages: Math.max(1, Math.ceil(total / lim)), totalResults: total, pageSize: lim },
    });
  } catch (e) {
    next(e);
  }
};

exports.featured = async (req, res, next) => {
  try {
    const data = await Listing.find({ status: 'approved', featured: true, ...inStockClause })
      .populate('category', 'name icon')
      .populate('seller', 'name businessName')
      .sort({ views: -1 })
      .limit(8)
      .lean();
    res.json({ success: true, data: data.map(withSlug) });
  } catch (e) {
    next(e);
  }
};

exports.getOne = async (req, res, next) => {
  try {
    const d = await findByIdOrSlug(req.params.id);
    if (!d) throw new ApiError(404, 'Listing not found');
    const own =
      req.user &&
      (String(d.seller?._id || d.seller) === String(req.user._id) || req.user.role === 'admin');
    const isPublic = ['approved', 'sold'].includes(d.status);
    if (!isPublic && !own) throw new ApiError(404, 'Listing not available');

    const isRefresh = String(req.query.refresh || '') === '1';
    const result = withSlug(d);
    if (isPublic && !own && !isRefresh) {
      result.views = (Number(d.views) || 0) + 1;
      // Non-blocking atomic increment removes an extra Atlas round-trip from response time.
      Listing.updateOne({ _id: d._id }, { $inc: { views: 1 } }).catch(() => {});
    }
    res.json({ success: true, data: result });
  } catch (e) {
    next(e);
  }
};

exports.mine = async (req, res, next) => {
  try {
    const data = await Listing.find({ seller: req.user._id })
      .populate('category', 'name icon')
      .sort({ createdAt: -1 })
      .lean();
    res.json({ success: true, data: data.map(withSlug) });
  } catch (e) {
    next(e);
  }
};

exports.create = async (req, res, next) => {
  try {
    const slug = await uniqueSlug(req.body.title);
    const created = await Listing.create({
      seller: req.user._id,
      title: req.body.title,
      slug,
      description: req.body.description,
      price: Number(req.body.price),
      stock: normStock(req.body.stock, 1, 1),
      category: req.body.category,
      condition: req.body.condition || 'used',
      location: req.body.location,
      images: Array.isArray(req.body.images)
        ? req.body.images
            .filter((u) => typeof u === 'string' && /^https?:\/\//i.test(u.trim()))
            .slice(0, 6)
        : [],
      status: 'pending',
    });
    const out = withSlug(created);
    emitToAdminsAndUsers([created.seller], 'listing:updated', {
      entityId: String(created._id),
      status: created.status,
      slug: out.slug,
      action: 'created',
    });
    res.status(201).json({ success: true, data: out });
  } catch (e) {
    next(e);
  }
};

async function own(req, id) {
  const d = await Listing.findById(id);
  if (!d) throw new ApiError(404, 'Listing not found');
  if (String(d.seller) !== String(req.user._id) && req.user.role !== 'admin')
    throw new ApiError(403, 'Not your listing');
  return d;
}

exports.update = async (req, res, next) => {
  try {
    const d = await own(req, req.params.id);
    ['title', 'description', 'price', 'category', 'condition', 'location'].forEach((k) => {
      if (req.body[k] !== undefined) d[k] = req.body[k];
    });
    if (req.body.images !== undefined) {
      d.images = Array.isArray(req.body.images)
        ? req.body.images
            .filter((u) => typeof u === 'string' && /^https?:\/\//i.test(u.trim()))
            .slice(0, 6)
        : [];
    }
    if (!d.slug) d.slug = await uniqueSlug(d.title, d._id);
    const prevStatus = d.status;
    if (req.body.stock !== undefined) d.stock = normStock(req.body.stock, 0, d.stock ?? 1);
    if (['rejected', 'removed'].includes(d.status)) d.status = 'pending';
    else if (d.status === 'sold' && typeof d.stock === 'number' && d.stock > 0) d.status = 'approved';
    await d.save();
    const out = withSlug(d);
    emitToAdminsAndUsers([d.seller], 'listing:updated', {
      entityId: String(d._id),
      status: d.status,
      slug: out.slug,
      action: 'updated',
    });
    if (['approved', 'sold'].includes(prevStatus) || ['approved', 'sold'].includes(d.status)) {
      emitPublic('listing:public', {
        entityId: String(d._id),
        status: d.status,
        slug: out.slug,
        action: 'updated',
      });
    }
    res.json({ success: true, data: out });
  } catch (e) {
    next(e);
  }
};

exports.remove = async (req, res, next) => {
  try {
    const d = await own(req, req.params.id);
    d.status = 'removed';
    await d.save();
    emitToAdminsAndUsers([d.seller], 'listing:updated', {
      entityId: String(d._id),
      status: 'removed',
      slug: d.slug || slugify(d.title),
      action: 'removed',
    });
    emitPublic('listing:public', {
      entityId: String(d._id),
      status: 'removed',
      slug: d.slug || slugify(d.title),
      action: 'removed',
    });
    res.json({ success: true, message: 'Listing removed (orders preserved)' });
  } catch (e) {
    next(e);
  }
};

exports.adminList = async (req, res, next) => {
  try {
    const q = {};
    if (req.query.status) q.status = req.query.status;
    if (req.query.seller && OBJECT_ID_RE.test(req.query.seller)) q.seller = req.query.seller;
    if (req.query.search) q.title = new RegExp(esc(req.query.search), 'i');
    const sorts = {
      'price-asc': { price: 1 },
      'price-desc': { price: -1 },
      popular: { views: -1 },
      oldest: { createdAt: 1 },
      newest: { createdAt: -1 },
    };
    const sortObj = sorts[req.query.sort] || sorts.newest;
    const data = await Listing.find(q)
      .populate('category', 'name')
      .populate('seller', 'name email')
      .sort(sortObj)
      .limit(200)
      .lean();
    res.json({ success: true, data: data.map(withSlug) });
  } catch (e) {
    next(e);
  }
};

exports.adminSet = async (req, res, next) => {
  try {
    const d = await Listing.findById(req.params.id);
    if (!d) throw new ApiError(404, 'Listing not found');
    if (req.body.status) d.status = req.body.status;
    if (req.body.featured !== undefined) d.featured = !!req.body.featured;
    if (!d.slug) d.slug = await uniqueSlug(d.title, d._id);
    await d.save();
    const sellerId = d.seller;
    if (req.body.status) {
      await notify(
        sellerId,
        `Listing ${d.status}`,
        `"${d.title}" is now ${d.status}.`,
        d.status === 'approved' ? 'success' : 'warning',
        '/dashboard/seller/listings'
      );
    }
    const populated = await Listing.findById(d._id)
      .populate('category', 'name')
      .populate('seller', 'name email')
      .lean();
    const out = withSlug(populated || d);
    emitToAdminsAndUsers([sellerId], 'listing:updated', {
      entityId: String(d._id),
      status: d.status,
      featured: Boolean(d.featured),
      slug: out.slug,
      action: 'moderated',
    });
    emitPublic('listing:public', {
      entityId: String(d._id),
      status: d.status,
      featured: Boolean(d.featured),
      slug: out.slug,
      action: 'moderated',
    });
    res.json({ success: true, data: out });
  } catch (e) {
    next(e);
  }
};