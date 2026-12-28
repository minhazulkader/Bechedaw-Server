const N=require('../module/notifications/notification.model');module.exports=(user,title,message,type='info',link='')=>user?N.create({user,title,message,type,link}):null;
