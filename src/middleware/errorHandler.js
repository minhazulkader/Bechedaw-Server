module.exports=(err,req,res,next)=>{const s=err.status||(err.name==='ValidationError'?422:500);if(s>=500)console.error(err);res.status(s).json({success:false,message:err.message||'Server error'})};
