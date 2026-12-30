const Stripe = require('stripe');
const Listing = require('../listings/listing.model');
const Order = require('../orders/order.model');
const Payment = require('./payment.model');
const ApiError = require('../../utils/ApiError');
const notify = require('../../utils/notify');
const { emitToAdminsAndUsers, emitPublic } = require('../../utils/realtime');

const stripe = () => {
  if (!process.env.STRIPE_SECRET_KEY) {
    throw new ApiError(503, 'Stripe is not configured on the server');
  }
  return new Stripe(process.env.STRIPE_SECRET_KEY);
};

const toMinorUnits = (bdt) => Math.round(Number(bdt) * 100);

const frontendBase = () =>
  (process.env.FRONTEND_URL || process.env.CORS_ORIGIN || 'http://localhost:3000')
    .split(',')[0]
    .trim()
    .replace(/\/+$/, '');

async function finalizePaidCheckout({ session, payment, requireBuyerId = null }) {
  if (requireBuyerId) {
    if (
      String(payment.buyer) !== String(requireBuyerId) ||
      String(session.metadata?.userId || session.metadata?.buyerId || '') !== String(requireBuyerId)
    ) {
      throw new ApiError(403, 'Session does not belong to you');
    }
  } else if (
    (session.metadata?.userId || session.metadata?.buyerId) &&
    String(session.metadata?.userId || session.metadata?.buyerId) !== String(payment.buyer)
  ) {
    throw new ApiError(422, 'Session buyer mismatch');
  }

  if (payment.stripeSessionId && String(session.id || '') !== String(payment.stripeSessionId)) {
    throw new ApiError(422, 'Session mismatch');
  }

  if (String(session.metadata?.orderId || '') !== String(payment.order)) {
    throw new ApiError(422, 'Session order mismatch');
  }

  if (session.metadata?.paymentId && String(session.metadata.paymentId) !== String(payment._id)) {
    throw new ApiError(422, 'Session payment mismatch');
  }

  if (payment.status === 'paid') {
    return { payment, alreadyProcessed: true };
  }

  if (payment.status === 'refunded') {
    throw new ApiError(422, 'Payment has been refunded');
  }

  const order = await Order.findById(payment.order);
  if (!order || order.orderStatus === 'cancelled') {
    throw new ApiError(422, 'Order is cancelled or invalid');
  }

  if (session.status !== 'complete' || session.payment_status !== 'paid') {
    throw new ApiError(422, 'Checkout is not paid');
  }

  if (String(session.currency || '').toLowerCase() !== 'bdt') {
    throw new ApiError(422, 'Currency mismatch');
  }

  if (session.amount_total !== toMinorUnits(payment.amount)) {
    throw new ApiError(422, 'Amount mismatch');
  }

  const paymentIntentId =
    typeof session.payment_intent === 'string'
      ? session.payment_intent
      : session.payment_intent?.id || '';

  // Atomic conditional transition guarantees only one concurrent caller (verify or webhook) fulfills the order.
  const claimed = await Payment.findOneAndUpdate(
    { _id: payment._id, status: { $in: ['pending', 'failed'] } },
    {
      $set: {
        status: 'paid',
        ...(paymentIntentId
          ? { stripePaymentIntent: paymentIntentId, transactionId: paymentIntentId }
          : {}),
      },
    },
    { new: true }
  );

  if (!claimed) {
    const latest = await Payment.findById(payment._id);
    if (latest?.status === 'refunded') {
      throw new ApiError(422, 'Payment has been refunded');
    }
    return { payment: latest || payment, alreadyProcessed: true };
  }

  const orderConfirmed = await Order.updateOne(
    { _id: order._id, orderStatus: 'pending' },
    { $set: { paymentStatus: 'paid', orderStatus: 'confirmed' } }
  );
  if (!orderConfirmed.matchedCount) {
    await Order.updateOne(
      { _id: order._id, orderStatus: { $ne: 'cancelled' } },
      { $set: { paymentStatus: 'paid' } }
    );
  }

  const rawListing = await Listing.collection.findOne({ _id: order.listing });
  if (rawListing && rawListing.status === 'approved') {
    if (typeof rawListing.stock === 'number') {
      const updated = await Listing.findOneAndUpdate(
        { _id: order.listing, status: 'approved', stock: { $gt: 0 } },
        { $inc: { stock: -1, salesCount: 1 } },
        { new: true }
      );
      if (updated && updated.stock <= 0) {
        await Listing.findOneAndUpdate(
          { _id: order.listing, status: 'approved', stock: { $lte: 0 } },
          { $set: { status: 'sold' } }
        );
      }
    } else {
      await Listing.findOneAndUpdate(
        { _id: order.listing, status: 'approved', stock: { $exists: false } },
        { $set: { stock: 0, status: 'sold' }, $inc: { salesCount: 1 } }
      );
    }
  }

  await notify(order.seller, 'New sale', 'Payment verified for your item.', 'success', '/dashboard/seller/sales');
  await notify(order.buyer, 'Payment successful', 'Payment verified. Seller will ship soon.', 'success', '/dashboard/user/orders');

  emitToAdminsAndUsers([order.buyer, order.seller], 'order:updated', {
    entityId: String(order._id),
    paymentStatus: 'paid',
    action: 'paid',
  });
  emitToAdminsAndUsers([order.buyer, order.seller], 'payment:updated', {
    entityId: String(claimed._id),
    status: 'paid',
    action: 'paid',
  });
  emitToAdminsAndUsers([order.seller], 'listing:updated', {
    entityId: String(order.listing),
    action: 'stock',
  });
  emitPublic('listing:public', {
    entityId: String(order.listing),
    action: 'stock',
  });

  return { payment: claimed, alreadyProcessed: false };
}

exports.checkout = async (req, res, next) => {
  try {
    if (!req.body.listingId || !req.body.shippingAddress) {
      throw new ApiError(422, 'listingId and shippingAddress are required');
    }
    const listing = await Listing.findById(req.body.listingId);
    if (!listing || listing.status !== 'approved') {
      throw new ApiError(404, listing?.status === 'sold' ? 'This item is sold out' : 'Listing not available');
    }
    if (typeof listing.stock === 'number' && listing.stock < 1) {
      throw new ApiError(422, 'This item is sold out');
    }
    if (String(listing.seller) === String(req.user._id)) {
      throw new ApiError(422, 'You cannot buy your own listing');
    }
    const s = stripe();
    const unitAmount = toMinorUnits(listing.price);
    if (!Number.isFinite(unitAmount) || unitAmount < 100) {
      throw new ApiError(422, 'Invalid listing price');
    }
    const order = await Order.create({
      buyer: req.user._id,
      seller: listing.seller,
      listing: listing._id,
      amount: listing.price,
      currency: 'bdt',
      shippingAddress: String(req.body.shippingAddress).slice(0, 500),
      phone: req.body.phone || '',
      paymentStatus: 'pending',
      orderStatus: 'pending',
    });
    const payment = await Payment.create({
      order: order._id,
      buyer: req.user._id,
      seller: listing.seller,
      amount: listing.price,
      currency: 'bdt',
      method: 'stripe',
      status: 'pending',
    });
    const base = frontendBase();
    let session;
    try {
      session = await s.checkout.sessions.create({
        mode: 'payment',
        payment_method_types: ['card'],
        client_reference_id: String(order._id),
        ...(req.user.email ? { customer_email: req.user.email } : {}),
        line_items: [
          {
            price_data: {
              currency: 'bdt',
              unit_amount: unitAmount,
              product_data: {
                name: listing.title.slice(0, 120),
                description: `Bechedaw • ${listing.location}`,
              },
            },
            quantity: 1,
          },
        ],
        success_url:
          process.env.STRIPE_SUCCESS_URL ||
          `${base}/dashboard/user/orders?payment=success&session_id={CHECKOUT_SESSION_ID}`,
        cancel_url: process.env.STRIPE_CANCEL_URL || `${base}/listings?payment=cancelled`,
        metadata: {
          orderId: String(order._id),
          paymentId: String(payment._id),
          buyerId: String(req.user._id),
          userId: String(req.user._id),
          listingId: String(listing._id),
          sellerId: String(listing.seller),
          buyerEmail: req.user.email || '',
          amountBdt: String(listing.price),
        },
      });
    } catch (stripeErr) {
      await Promise.allSettled([Payment.findByIdAndDelete(payment._id), Order.findByIdAndDelete(order._id)]);
      throw new ApiError(422, stripeErr?.message || 'Stripe could not create BDT checkout session');
    }
    payment.stripeSessionId = session.id;
    payment.transactionId = session.id;
    await payment.save();
    emitToAdminsAndUsers([req.user._id, listing.seller], 'order:updated', {
      entityId: String(order._id),
      orderStatus: 'pending',
      paymentStatus: 'pending',
      action: 'created',
    });
    emitToAdminsAndUsers([req.user._id], 'payment:updated', {
      entityId: String(payment._id),
      status: 'pending',
      action: 'created',
    });
    res.status(201).json({
      success: true,
      data: {
        orderId: order._id,
        paymentId: payment._id,
        url: session.url,
        sessionId: session.id,
        amount: listing.price,
        currency: 'bdt',
      },
    });
  } catch (e) {
    next(e);
  }
};

exports.verify = async (req, res, next) => {
  try {
    if (!req.body.sessionId) {
      throw new ApiError(422, 'sessionId is required');
    }
    const s = stripe();
    let session;
    try {
      session = await s.checkout.sessions.retrieve(req.body.sessionId);
    } catch {
      throw new ApiError(422, 'Invalid Stripe session');
    }
    const payment = await Payment.findOne({ stripeSessionId: req.body.sessionId });
    if (!payment) {
      throw new ApiError(404, 'Payment not found for this session');
    }
    const { payment: updated, alreadyProcessed } = await finalizePaidCheckout({
      session,
      payment,
      requireBuyerId: req.user._id,
    });
    if (alreadyProcessed) {
      return res.json({ success: true, message: 'Already verified', data: updated });
    }
    res.json({ success: true, data: updated });
  } catch (e) {
    next(e);
  }
};

exports.webhook = async (req, res) => {
  const secret = process.env.STRIPE_WEBHOOK_SECRET;
  if (!secret || !process.env.STRIPE_SECRET_KEY) {
    return res.status(503).json({ success: false, message: 'Stripe webhook is not configured on the server' });
  }
  const sig = req.headers['stripe-signature'];
  if (!sig) {
    return res.status(400).json({ success: false, message: 'Missing stripe-signature header' });
  }
  if (!Buffer.isBuffer(req.body)) {
    return res.status(400).json({ success: false, message: 'Raw request body is required for webhook verification' });
  }

  let event;
  try {
    const s = stripe();
    event = s.webhooks.constructEvent(req.body, sig, secret);
  } catch {
    return res.status(400).json({ success: false, message: 'Invalid webhook signature' });
  }

  if (event.type !== 'checkout.session.completed') {
    return res.json({ received: true, ignored: true });
  }

  try {
    const session = event.data?.object;
    if (!session?.id) {
      return res.status(400).json({ success: false, message: 'Invalid checkout session payload' });
    }
    const payment = await Payment.findOne({ stripeSessionId: session.id });
    if (!payment) {
      return res.json({ received: true, matched: false });
    }
    const { alreadyProcessed } = await finalizePaidCheckout({ session, payment });
    return res.json({ received: true, processed: !alreadyProcessed, alreadyProcessed });
  } catch (e) {
    if (e?.status && e.status >= 400 && e.status < 500) {
      return res.status(e.status).json({ success: false, message: e.message });
    }
    console.error('Stripe webhook processing error:', e?.message || 'Unknown error');
    return res.status(500).json({ success: false, message: 'Webhook processing failed' });
  }
};

exports.listAdmin = async (req, res, next) => {
  try {
    res.json({
      success: true,
      data: await Payment.find()
        .populate('order', 'orderStatus paymentStatus')
        .populate('buyer', 'name email')
        .populate('seller', 'name email businessName')
        .sort({ createdAt: -1 })
        .limit(200),
    });
  } catch (e) {
    next(e);
  }
};

exports.listMine = async (req, res, next) => {
  try {
    res.json({ success: true, data: await Payment.find({ buyer: req.user._id }).sort({ createdAt: -1 }) });
  } catch (e) {
    next(e);
  }
};
