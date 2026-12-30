const r = require('express').Router();
const { requireAuth } = require('../../middleware/auth.middleware');
const { registerClient } = require('../../utils/realtime');

// Public catalog-only invalidation stream (zero private user/order/payment data).
r.get('/public', (req, res) => {
  registerClient(req, res, { userId: null, role: 'public', sellerStatus: 'none' });
});

// Authenticated role-aware stream (strictly requires Bearer JWT).
r.get('/stream', requireAuth, (req, res) => {
  registerClient(req, res, {
    userId: req.user._id,
    role: req.user.role,
    sellerStatus: req.user.sellerStatus || 'none',
  });
});

module.exports = r;
