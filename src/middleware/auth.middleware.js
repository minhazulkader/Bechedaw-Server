const {createSecretKey}=require('crypto');
const {jwtVerify,createRemoteJWKSet}=require('jose');
const User=require('../module/users/user.model');const ApiError=require('../utils/ApiError');
let jwks=null;const getJwks=()=>{const b=(process.env.BETTER_AUTH_URL||'http://localhost:3000').trim().replace(/\/+$/,'');if(!jwks)jwks=createRemoteJWKSet(new URL(`${b}/api/auth/jwks`));return jwks};
async function verifyToken(t){try{return(await jwtVerify(t,getJwks())).payload}catch(e1){if(!process.env.BETTER_AUTH_SECRET)throw e1;return(await jwtVerify(t,createSecretKey(Buffer.from(process.env.BETTER_AUTH_SECRET)),{algorithms:['HS256']})).payload}}
async function requireAuth(req,res,next){try{const h=req.headers.authorization||'';if(!h.startsWith('Bearer '))throw new ApiError(401,'Authentication required');const p=await verifyToken(h.slice(7).trim());const id=p.sub||p.id;if(!id)throw new ApiError(401,'Invalid token');const u=await User.findById(id);if(!u)throw new ApiError(401,'User not found');if(u.banned)throw new ApiError(403,'Account is banned');req.user=u;req.tokenPayload=p;next()}catch(e){next(e.status?e:new ApiError(401,'Invalid or expired token'))}}
const requireRole=(...r)=>(req,res,next)=>req.user&&r.includes(req.user.role)?next():next(new ApiError(403,'Forbidden: insufficient role'));
const requireAdmin=requireRole('admin'),requireUser=requireRole('user','seller','admin');
const requireApprovedSeller=(req,res,next)=>req.user.role==='seller'&&req.user.sellerStatus==='approved'?next():next(new ApiError(403,'Only approved sellers can perform this action'));
module.exports={requireAuth,requireRole,requireAdmin,requireUser,requireApprovedSeller,verifyToken};
