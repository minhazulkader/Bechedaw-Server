const r=require('express').Router(),c=require('./user.controller'),{requireAuth,requireAdmin}=require('../../middleware/auth.middleware');
r.get('/me',requireAuth,c.me);r.put('/me',requireAuth,c.updateProfile);r.patch('/me',requireAuth,c.updateProfile);
r.get('/',requireAuth,requireAdmin,c.list);r.patch('/:id/ban',requireAuth,requireAdmin,c.setBan);r.patch('/:id/promote',requireAuth,requireAdmin,c.promote);module.exports=r;
