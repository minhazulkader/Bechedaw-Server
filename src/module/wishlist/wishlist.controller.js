const W=require('./wishlist.model'),ApiError=require('../../utils/ApiError');
exports.list=async(req,res,next)=>{try{res.json({success:true,data:await W.find({user:req.user._id}).populate({path:'listing',populate:{path:'category',select:'name icon'}}).sort({createdAt:-1})})}catch(e){next(e)}};
exports.add=async(req,res,next)=>{try{if(await W.findOne({user:req.user._id,listing:req.body.listingId}))throw new ApiError(409,'Already in wishlist');res.status(201).json({success:true,data:await W.create({user:req.user._id,listing:req.body.listingId})})}catch(e){next(e)}};
exports.remove=async(req,res,next)=>{try{await W.findOneAndDelete({user:req.user._id,listing:req.params.listingId});res.json({success:true,message:'Removed'})}catch(e){next(e)}};
