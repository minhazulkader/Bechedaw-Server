const N = require('../module/notifications/notification.model');
const { emitToUsers } = require('./realtime');

module.exports = async (user, title, message, type = 'info', link = '') => {
  if (!user) return null;
  const doc = await N.create({ user, title, message, type, link });
  emitToUsers([user], 'notification:created', {
    entityId: String(doc._id),
    notificationType: type,
  });
  return doc;
};
