require('dotenv').config();
const mongoose=require('mongoose');
const app=require('./src/app');
const PORT=process.env.PORT||5000;
mongoose.connect(process.env.MONGODB_URI).then(()=>app.listen(PORT,()=>console.log(`Bechedaw API on :${PORT}`))).catch(e=>{console.error(e);process.exit(1)});
