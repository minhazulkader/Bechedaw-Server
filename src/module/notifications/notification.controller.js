const N=require('./notification.model'),{emitToUsers}=require('../../utils/realtime');
exports.list=async(req,res,next)=>{try{res.json({success:true,data:await N.find({user:req.user._id}).sort({createdAt:-1}).limit(100).lean()})}catch(e){next(e)}};
exports.markRead=async(req,res,next)=>{try{await N.findOneAndUpdate({_id:req.params.id,user:req.user._id},{read:true});emitToUsers([req.user._id],'notification:updated',{entityId:String(req.params.id),action:'read'});res.json({success:true})}catch(e){next(e)}};
exports.markAll=async(req,res,next)=>{try{await N.updateMany({user:req.user._id},{read:true});emitToUsers([req.user._id],'notification:updated',{action:'read-all'});res.json({success:true})}catch(e){next(e)}};
