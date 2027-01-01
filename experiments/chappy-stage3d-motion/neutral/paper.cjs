const {app,BrowserWindow,ipcMain}=require('electron'),fs=require('fs'),path=require('path'),{spawn}=require('child_process'),v8=require('v8');
const batch='paper', library=path.resolve(process.argv.at(-1));
process.chdir(__dirname);
const jobs=JSON.parse(fs.readFileSync(batch+'.jobs.json'));
const log=m=>fs.appendFileSync(batch+'.log',new Date().toISOString()+' '+m+'\n');
app.setPath('userData',path.resolve(__dirname,'cache-'+batch));
app.commandLine.appendSwitch('disable-background-timer-throttling');
let win,f,exitPromise,job;
function finish(err){log(err||'DONE');app.exit(err?1:0)}
process.on('uncaughtException',e=>finish(e.stack));
app.whenReady().then(()=>{
 win=new BrowserWindow({show:false,width:640,height:720,webPreferences:{preload:path.join(library,'bundle.js'),backgroundThrottling:false,sandbox:true,nodeIntegration:false,contextIsolation:true}});
 win.webContents.on('render-process-gone',(_,info)=>finish(info.reason));
 win.webContents.on('preload-error',(_,p,e)=>finish(e.stack));
 win.webContents.on('console-message',(_,d)=>{if(d.level!=='info')log(d.message||d)});
 ipcMain.handle('load',()=>({...v8.deserialize(fs.readFileSync(path.join(library,'model.bin'))),jobs}));
 ipcMain.handle('begin',(_,idx)=>{
  job=jobs[idx];log('start '+job.id);
  f=spawn('ffmpeg',['-v','error','-y','-f','rawvideo','-pix_fmt','rgba','-s','1248x660','-r','30','-i','-','-vf','crop=484:570:70:8,scale=544:640,setsar=1,format=yuv420p','-c:v','libx264','-crf','14','-preset','fast','paper.mp4'],{windowsHide:true,stdio:['pipe','ignore','pipe']});
  f.stderr.on('data',b=>log(b.toString()));
  f.stdin.on('error',e=>finish(e.message));
  exitPromise=new Promise(resolve=>f.on('close',resolve));
 });
 ipcMain.handle('frame',(_,buf)=>new Promise((resolve,reject)=>f.stdin.write(Buffer.from(buf.buffer,buf.byteOffset,buf.byteLength),err=>err?reject(err):resolve(true))));
 ipcMain.handle('end',async(_,n,t)=>{f.stdin.end();if(await exitPromise)throw Error('encoder');log(job.id+' '+n+' '+Math.round(t)+'ms')});
 ipcMain.on('perf',(_,m)=>log(m));ipcMain.on('finish',(_,e)=>finish(e));
 win.loadFile(path.join(library,'page.html'));
});
