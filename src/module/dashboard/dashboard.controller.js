const mongoose = require('mongoose');
const User = require('../users/user.model');
const Listing = require('../listings/listing.model');
const Order = require('../orders/order.model');
const Wishlist = require('../wishlist/wishlist.model');
const Review = require('../reviews/review.model');
const App = require('../sellerApplications/sellerApplication.model');

const oid = (id) => new mongoose.Types.ObjectId(id);
const mfmt = '%Y-%m';

exports.userStats = async (req, res, next) => {
  try {
    const uid = oid(req.user._id);
    const [orderAgg, wishlistCount, recentOrders, recentReviews] = await Promise.all([
      Order.aggregate([
        { $match: { buyer: uid } },
        {
          $group: {
            _id: null,
            totalOrders: { $sum: 1 },
            spent: { $sum: { $cond: [{ $eq: ['$paymentStatus', 'paid'] }, '$amount', 0] } },
          },
        },
      ]),
      Wishlist.countDocuments({ user: uid }),
      Order.find({ buyer: uid })
        .populate('listing', 'title images price')
        .sort({ createdAt: -1 })
        .limit(5)
        .lean(),
      Review.find({ buyer: uid })
        .populate('listing', 'title')
        .sort({ createdAt: -1 })
        .limit(5)
        .lean(),
    ]);
    const [g] = orderAgg;
    res.json({
      success: true,
      data: {
        totalOrders: g?.totalOrders || 0,
        totalSpent: g?.spent || 0,
        wishlistCount,
        recentOrders,
        recentReviews,
      },
    });
  } catch (e) {
    next(e);
  }
};

exports.sellerStats = async (req, res, next) => {
  try {
    const uid = oid(req.user._id);
    const [byStatus, listingTotals, orderTotals, monthly, recentOrders] = await Promise.all([
      Listing.aggregate([{ $match: { seller: uid } }, { $group: { _id: '$status', count: { $sum: 1 } } }]),
      Listing.aggregate([
        { $match: { seller: uid } },
        {
          $group: {
            _id: null,
            totalListings: { $sum: 1 },
            totalSoldUnits: { $sum: { $ifNull: ['$salesCount', 0] } },
            soldOutCount: {
              $sum: {
                $cond: [
                  {
                    $or: [
                      { $eq: ['$status', 'sold'] },
                      { $and: [{ $eq: [{ $type: '$stock' }, 'number'] }, { $lte: ['$stock', 0] }] },
                    ],
                  },
                  1,
                  0,
                ],
              },
            },
          },
        },
      ]),
      Order.aggregate([
        { $match: { seller: uid } },
        {
          $group: {
            _id: null,
            totalOrders: { $sum: 1 },
            revenue: { $sum: { $cond: [{ $eq: ['$paymentStatus', 'paid'] }, '$amount', 0] } },
            pendingShipments: {
              $sum: {
                $cond: [
                  {
                    $and: [
                      { $eq: ['$paymentStatus', 'paid'] },
                      { $in: ['$orderStatus', ['pending', 'confirmed']] },
                    ],
                  },
                  1,
                  0,
                ],
              },
            },
          },
        },
      ]),
      Order.aggregate([
        { $match: { seller: uid, paymentStatus: 'paid' } },
        {
          $group: {
            _id: { $dateToString: { format: mfmt, date: '$createdAt' } },
            revenue: { $sum: '$amount' },
            orders: { $sum: 1 },
          },
        },
        { $sort: { _id: 1 } },
        { $limit: 12 },
      ]),
      Order.find({ seller: uid })
        .populate('listing', 'title')
        .populate('buyer', 'name email')
        .sort({ createdAt: -1 })
        .limit(8)
        .lean(),
    ]);
    const [lsAgg] = listingTotals;
    const [g] = orderTotals;
    res.json({
      success: true,
      data: {
        byStatus,
        totalListings: lsAgg?.totalListings || 0,
        totalSoldUnits: lsAgg?.totalSoldUnits || 0,
        soldOutCount: lsAgg?.soldOutCount || 0,
        totalOrders: g?.totalOrders || 0,
        revenue: g?.revenue || 0,
        pendingShipments: g?.pendingShipments || 0,
        monthly,
        recentOrders,
      },
    });
  } catch (e) {
    next(e);
  }
};

exports.adminStats = async (req, res, next) => {
  try {
    const [
      users,
      sellers,
      pendingApps,
      approvedSellers,
      listingByStatus,
      ordAgg,
      monthlyOrders,
      monthlyListings,
      popularCategories,
      sellerTrend,
    ] = await Promise.all([
      User.countDocuments(),
      User.countDocuments({ role: 'seller' }),
      App.countDocuments({ status: 'pending' }),
      User.countDocuments({ role: 'seller', sellerStatus: 'approved' }),
      Listing.aggregate([{ $group: { _id: '$status', count: { $sum: 1 } } }]),
      Order.aggregate([
        {
          $group: {
            _id: null,
            totalOrders: { $sum: 1 },
            revenue: { $sum: { $cond: [{ $eq: ['$paymentStatus', 'paid'] }, '$amount', 0] } },
          },
        },
      ]),
      Order.aggregate([
        {
          $group: {
            _id: { $dateToString: { format: mfmt, date: '$createdAt' } },
            orders: { $sum: 1 },
            revenue: { $sum: { $cond: [{ $eq: ['$paymentStatus', 'paid'] }, '$amount', 0] } },
          },
        },
        { $sort: { _id: 1 } },
        { $limit: 12 },
      ]),
      Listing.aggregate([
        {
          $group: {
            _id: { $dateToString: { format: mfmt, date: '$createdAt' } },
            listings: { $sum: 1 },
          },
        },
        { $sort: { _id: 1 } },
        { $limit: 12 },
      ]),
      Listing.aggregate([
        { $match: { status: 'approved' } },
        { $group: { _id: '$category', count: { $sum: 1 }, views: { $sum: '$views' } } },
        { $lookup: { from: 'categories', localField: '_id', foreignField: '_id', as: 'category' } },
        { $unwind: '$category' },
        { $project: { _id: 0, name: '$category.name', icon: '$category.icon', count: 1, views: 1 } },
        { $sort: { count: -1 } },
        { $limit: 6 },
      ]),
      App.aggregate([
        { $match: { status: 'approved' } },
        {
          $group: {
            _id: { $dateToString: { format: mfmt, date: '$createdAt' } },
            approved: { $sum: 1 },
          },
        },
        { $sort: { _id: 1 } },
        { $limit: 12 },
      ]),
    ]);
    const [ord] = ordAgg;
    res.json({
      success: true,
      data: {
        totalUsers: users,
        totalSellers: sellers,
        pendingApplications: pendingApps,
        approvedSellers,
        totalListings: listingByStatus.reduce((a, b) => a + b.count, 0),
        listingByStatus,
        totalOrders: ord?.totalOrders || 0,
        revenue: ord?.revenue || 0,
        monthlyOrders,
        monthlyListings,
        popularCategories,
        sellerTrend,
      },
    });
  } catch (e) {
    next(e);
  }
};
