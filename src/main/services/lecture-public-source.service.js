"use strict";
const dns=require('node:dns').promises,net=require('node:net'),http=require('node:http'),https=require('node:https');
const blocked=new net.BlockList();
for(const [a,p] of [['0.0.0.0',8],['10.0.0.0',8],['100.64.0.0',10],['127.0.0.0',8],['169.254.0.0',16],['172.16.0.0',12],['192.168.0.0',16],['192.0.0.0',24],['192.0.2.0',24],['198.18.0.0',15],['198.51.100.0',24],['203.0.113.0',24],['224.0.0.0',3]])blocked.addSubnet(a,p,'ipv4');
function publicAddress(a){const family=net.isIP(a);if(family===4)return !blocked.check(a,'ipv4');if(family===6)return /^[23][0-9a-f]{3}:/i.test(a)&&!/^2001:db8:/i.test(a);return false;}
async function fetchPublicHtml(input,{lookup=dns.lookup,request,maxBytes=2*1024*1024,timeoutMs=15000,allowJson=false,allowPdf=false}={}){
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
    const type = String(res.headers['content-type'] || '').split(';')[0].trim().toLowerCase();
    const document = allowPdf && (type === 'application/pdf' || type === 'application/octet-stream' || /\.pdf$/i.test(url.pathname));
    const readable = ['text/html','text/plain','application/xhtml+xml'].includes(type);
    if (!document && !readable && !(allowJson && type === 'application/json')) {
      res.resume(); reject(Error('链接不是网页或文本，请下载原文件后上传')); return;
    }
    let bytes = 0, limit = document ? 32*1024*1024 : maxBytes;
    const chunks = [];
    res.on('data', chunk => {
      bytes += chunk.length;
      if (allowPdf && !chunks.length && chunk.subarray(0,5).toString() === '%PDF-') limit = 32*1024*1024;
      if (bytes > limit) { req.destroy(Error('文件超过读取上限，请下载后按章节上传')); return; }
      chunks.push(chunk);
    });
    res.on('end', () => {
      const body = Buffer.concat(chunks);
      if (allowPdf && body.subarray(0,1024).includes(Buffer.from('%PDF-')) && !/^\s*</.test(body.subarray(0,32).toString())) {
        resolve({pdf:body,url:String(url)}); return;
      }
      if (!readable && document) { reject(Error('来源未返回有效 PDF，请核对原件')); return; }
      resolve({html:body.toString('utf8'),url:String(url)});
    });
    res.on('error',reject);
   });const timer=setTimeout(()=>req.destroy(Error('链接读取超时')),remaining);req.on('close',()=>clearTimeout(timer));req.on('error',reject);req.end();
  });
  if(result.html!==undefined || result.pdf)return result;
  if(!result.redirect)throw Error('链接跳转没有目标地址');url=new URL(result.redirect,url);
 }
 throw Error('网页跳转次数过多');
}
async function extract(input,options={}) {
  let page;
  try { page = await fetchPublicHtml(input,{allowPdf:true}); }
  catch (err) {
    if (['ENOTFOUND','EAI_AGAIN'].includes(err.code)) throw Error('服务器无法解析来源域名，请核对网址或稍后单独重试');
    throw err;
  }
  const {defuddleExtract,sourceOutput} = require('./web-extractor.service')._internal;
  if (page.pdf) {
    const {PDFParse} = require('pdf-parse');
    const parser = new PDFParse({data:page.pdf});
    try {
      const {pages,total} = await parser.getText();
      const readable = pages.filter(p => p.text.trim());
      if (!readable.length) throw Error('PDF 没有可提取文字，可能是扫描件，请上传带文字层的版本或经核对的 OCR 文本');
      const text = readable.map(p => '【第 '+p.num+' 页】\n'+p.text.trim()).join('\n\n');
      const body = sourceOutput(text,text,options);
      body.extraction.totalPages = total;
      body.extraction.pagesWithText = readable.length;
      if (readable.length < total) {
        body.extraction.state = 'partial';
        body.extraction.missingTextPages = pages.filter(p => !p.text.trim()).map(p => p.num);
        body.text += '\n【无文字层或空白页：'+body.extraction.missingTextPages.join('、')+'】';
      }
      return {success:true,data:{...body,url:page.url,method:'public-http+pdf',title:new URL(page.url).pathname.split('/').pop()}};
    } finally { await parser.destroy(); }
  }
  if (/<title[^>]*>[^<]{0,50}(网站整改中|网站维护中|网站正在维护)[^<]*<\/title>/i.test(page.html)) throw Error('来源网站正在整改或维护，请更换可核验的来源');
  const body = await defuddleExtract(page.html,page.url,options);
  return {success:true,data:{...body,url:page.url,method:'public-http+defuddle'}};
}
module.exports={publicAddress,fetchPublicHtml,extract};
