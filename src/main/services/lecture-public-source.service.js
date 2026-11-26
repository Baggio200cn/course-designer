"use strict";
const dns=require('node:dns').promises,net=require('node:net'),http=require('node:http'),https=require('node:https');
const blocked=new net.BlockList();
for(const [a,p] of [['0.0.0.0',8],['10.0.0.0',8],['100.64.0.0',10],['127.0.0.0',8],['169.254.0.0',16],['172.16.0.0',12],['192.168.0.0',16],['192.0.0.0',24],['192.0.2.0',24],['198.18.0.0',15],['198.51.100.0',24],['203.0.113.0',24],['224.0.0.0',3]])blocked.addSubnet(a,p,'ipv4');
function publicAddress(a){const family=net.isIP(a);if(family===4)return !blocked.check(a,'ipv4');if(family===6)return /^[23][0-9a-f]{3}:/i.test(a)&&!/^2001:db8:/i.test(a);return false;}
async function fetchPublicHtml(input,{lookup=dns.lookup,request,maxBytes=2*1024*1024,timeoutMs=15000,allowJson=false}={}){
 const deadline=Date.now()+timeoutMs;
 for(let hop=0,url=new URL(input);hop<5;hop++){
  if(!['http:','https:'].includes(url.protocol)||url.username||url.password||(url.port&&!['80','443'].includes(url.port)))throw Error('仅支持不带凭据的公网 HTTP(S) 标准端口链接');
  const host=url.hostname.replace(/^\[|\]$/g,'');
  if(host==='localhost'||host.endsWith('.localhost')||host.endsWith('.local'))throw Error('不允许访问本机或内网链接');
  const addresses=net.isIP(host)?[{address:host,family:net.isIP(host)}]:await new Promise((resolve,reject)=>{const timer=setTimeout(()=>reject(Error('链接域名解析超时')),Math.max(1,deadline-Date.now()));Promise.resolve(lookup(host,{all:true})).then(resolve,reject).finally(()=>clearTimeout(timer));});
  if(!addresses.length||addresses.some(x=>!publicAddress(x.address)))throw Error('链接解析到非公网地址，已阻止访问');
  const pinned=addresses[0],remaining=deadline-Date.now();if(remaining<=0)throw Error('链接读取超时');
  const result=await new Promise((resolve,reject)=>{
   const req=(request|| (url.protocol==='https:'?https.request:http.request))(url,{method:'GET',headers:{'User-Agent':'Yuke-Lecture-Source/1.0','Accept':allowJson?'application/json':'text/html,text/plain','Accept-Encoding':'identity'},lookup:(_host,opts,cb)=>cb(null,opts?.all?[pinned]:pinned.address,pinned.family)},res=>{
    if(res.statusCode>=300&&res.statusCode<400){res.resume();resolve({redirect:res.headers.location});return;}
    if(res.statusCode!==200){res.resume();reject(Error('资料链接返回 HTTP '+res.statusCode));return;}
    if(!/^(text\/(html|plain)|application\/xhtml\+xml)/i.test(res.headers['content-type']||'') && !(allowJson && /^application\/json\b/i.test(res.headers['content-type']||''))){res.resume();reject(Error('链接不是网页或文本，请下载原文件后上传'));return;}
    let bytes=0;const chunks=[];res.on('data',chunk=>{bytes+=chunk.length;if(bytes>maxBytes){req.destroy(Error('网页超过2MB，请上传所需章节'));return;}chunks.push(chunk);});res.on('end',()=>resolve({html:Buffer.concat(chunks).toString('utf8'),url:String(url)}));res.on('error',reject);
   });const timer=setTimeout(()=>req.destroy(Error('链接读取超时')),remaining);req.on('close',()=>clearTimeout(timer));req.on('error',reject);req.end();
  });
  if(result.html!==undefined)return result;
  if(!result.redirect)throw Error('链接跳转没有目标地址');url=new URL(result.redirect,url);
 }
 throw Error('网页跳转次数过多');
}
async function extract(input,options={}){const page=await fetchPublicHtml(input);const body=await require('./web-extractor.service')._internal.defuddleExtract(page.html,page.url,options);return {success:true,data:{...body,url:page.url,method:'public-http+defuddle'}};}
module.exports={publicAddress,fetchPublicHtml,extract};
