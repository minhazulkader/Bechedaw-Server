const Order = require('./order.model');
const ApiError = require('../../utils/ApiError');
const notify = require('../../utils/notify');
const { emitToAdminsAndUsers } = require('../../utils/realtime');

const pop = (q) =>
  q
    .populate('listing', 'title images price')
    .populate('buyer', 'name email')
    .populate('seller', 'name email businessName');

exports.listMine = async (req, res, next) => {
  try {
    res.json({
      success: true,
      data: await pop(Order.find({ buyer: req.user._id })).sort({ createdAt: -1 }).lean(),
    });
  } catch (e) {
    next(e);
  }
};

exports.listSales = async (req, res, next) => {
  try {
    res.json({
      success: true,
      data: await pop(Order.find({ seller: req.user._id })).sort({ createdAt: -1 }).lean(),
    });
  } catch (e) {
    next(e);
  }
};

exports.listAdmin = async (req, res, next) => {
  try {
    const q = {};
    if (req.query.orderStatus) q.orderStatus = req.query.orderStatus;
    if (req.query.paymentStatus) q.paymentStatus = req.query.paymentStatus;
    if (req.query.from || req.query.to) {
      q.createdAt = {};
      if (req.query.from) {
        const d = new Date(String(req.query.from));
        if (!Number.isNaN(d.getTime())) q.createdAt.$gte = d;
      }
      if (req.query.to) {
        const d = new Date(String(req.query.to));
        if (!Number.isNaN(d.getTime())) {
          d.setHours(23, 59, 59, 999);
          q.createdAt.$lte = d;
        }
      }
      if (!Object.keys(q.createdAt).length) delete q.createdAt;
    }
    if (req.query.search) {
      const User = require('../users/user.model');
      const rx = new RegExp(
        String(req.query.search).replace(/[.*+?^${}()|[\]\\]/g, '\\$&'),
        'i'
      );
      const users = await User.find({ $or: [{ name: rx }, { email: rx }] }).select('_id').lean();
      const ors = [
        { buyer: { $in: users.map((u) => u._id) } },
        { seller: { $in: users.map((u) => u._id) } },
      ];
      if (/^[0-9a-fA-F]{24}$/.test(req.query.search)) ors.push({ _id: req.query.search });
      q.$or = ors;
    }
    res.json({
      success: true,
      data: await pop(Order.find(q)).sort({ createdAt: -1 }).limit(200).lean(),
    });
  } catch (e) {
    next(e);
  }
};

exports.getOne = async (req, res, next) => {
  try {
    const d = await pop(Order.findById(req.params.id));
    if (!d) throw new ApiError(404, 'Order not found');
    if (
      ![String(d.buyer._id), String(d.seller._id)].includes(String(req.user._id)) &&
      req.user.role !== 'admin'
    ) {
      throw new ApiError(403, 'Forbidden');
    }
    res.json({ success: true, data: d });
  } catch (e) {
    next(e);
  }
};

exports.invoice = async (req, res, next) => {
  try {
    const d = await pop(Order.findById(req.params.id));
    if (!d) throw new ApiError(404, 'Order not found');
    if (
      ![String(d.buyer._id), String(d.seller._id)].includes(String(req.user._id)) &&
      req.user.role !== 'admin'
    ) {
      throw new ApiError(403, 'Forbidden');
    }
    const Payment = require('../payments/payment.model');
    const pay = await Payment.findOne({ order: d._id }).lean();
    const esc = (s) =>
      String(s ?? '').replace(
        /[<>&"']/g,
        (c) => ({ '<': '&lt;', '>': '&gt;', '&': '&amp;', '"': '&quot;', "'": '&#39;' }[c])
      );
    res
      .setHeader('Content-Type', 'text/html')
      .send(
        `<!doctype html><html><head><title>Bechedaw Invoice</title><style>body{font-family:Arial;max-width:720px;margin:40px auto;padding:0 20px;color:#111}table{width:100%;border-collapse:collapse}td,th{border:1px solid #ddd;padding:10px}.total{font-size:20px;font-weight:bold}</style></head><body><h1>Bechedaw.com Invoice</h1><p>Order: ${esc(d._id)}<br>Date: ${esc(new Date(d.createdAt).toLocaleString())}<br>Buyer: ${esc(d.buyer?.name)} (${esc(d.buyer?.email)})<br>Seller: ${esc(d.seller?.businessName || d.seller?.name)}<br>Ship to: ${esc(d.shippingAddress)}</p><table><tr><th>Item</th><th>Amount (BDT)</th></tr><tr><td>${esc(d.listing?.title)}</td><td>${esc(d.amount)}</td></tr></table><p>Payment status: ${esc(d.paymentStatus)}<br>Order status: ${esc(d.orderStatus)}<br>Transaction: ${esc(pay?.transactionId || '—')}</p><p class="total">Total: BDT ${esc(d.amount)}</p><script>window.print()</script></body></html>`
      );
  } catch (e) {
    next(e);
  }
};

exports.updateStatus = async (req, res, next) => {
  try {
    const d = await Order.findById(req.params.id);
    if (!d) throw new ApiError(404, 'Order not found');
    const ns = req.body.orderStatus;
    const prevPaymentStatus = d.paymentStatus;

    if (req.user.role === 'admin') {
      if (req.body.refundRequested !== undefined) d.refundRequested = !!req.body.refundRequested;
      if (ns) d.orderStatus = ns;
      if (req.body.paymentStatus) d.paymentStatus = req.body.paymentStatus;
    } else if (String(d.seller) === String(req.user._id) && ['confirmed', 'shipped'].includes(ns)) {
      if (d.paymentStatus !== 'paid') {
        throw new ApiError(422, 'Order must be paid before confirming or shipping');
      }
      if (ns === 'shipped' && !['pending', 'confirmed'].includes(d.orderStatus)) {
        throw new ApiError(403, 'Invalid order status transition');
      }
      d.orderStatus = ns;
    } else if (
      String(d.seller) === String(req.user._id) &&
      ns === 'delivered' &&
      d.orderStatus === 'shipped'
    ) {
      d.orderStatus = 'delivered';
    } else if (
      String(d.buyer) === String(req.user._id) &&
      ns === 'delivered' &&
      d.orderStatus === 'shipped'
    ) {
      d.orderStatus = 'delivered';
    } else if (String(d.buyer) === String(req.user._id) && req.body.refundRequested) {
      d.refundRequested = true;
    } else {
      throw new ApiError(403, 'You cannot set this status');
    }

    await d.save();

    emitToAdminsAndUsers([d.buyer, d.seller], 'order:updated', {
      entityId: String(d._id),
      orderStatus: d.orderStatus,
      paymentStatus: d.paymentStatus,
      refundRequested: Boolean(d.refundRequested),
    });

    if (d.paymentStatus !== prevPaymentStatus) {
      emitToAdminsAndUsers([d.buyer, d.seller], 'payment:updated', {
        entityId: String(d._id),
        status: d.paymentStatus,
        action: 'updated',
      });
    }

    const msg = `Order status: ${d.orderStatus}${d.refundRequested ? ' • Refund requested' : ''}`;
    if (req.user.role === 'admin') {
      await Promise.all([
        notify(d.buyer, 'Order update', msg, 'info', `/dashboard/user/orders/${d._id}`),
        notify(d.seller, 'Order update', msg, 'info', '/dashboard/seller/sales'),
      ]);
    } else if (String(d.buyer) === String(req.user._id)) {
      await notify(d.seller, 'Order update', msg, 'info', '/dashboard/seller/sales');
    } else {
      await notify(d.buyer, 'Order update', msg, 'info', `/dashboard/user/orders/${d._id}`);
    }

    res.json({ success: true, data: d });
  } catch (e) {
    next(e);
  }
};
