'use strict';
// Scope the property and the material together. Only these reviewed lexical
// variants are folded; a measuring instrument alone never names its sample.
const equivalences=[
 {source:'土壤酸碱度',
   matrix:/土壤(?:样品|样本|试样)?|土样/u,reading:/酸碱度|ph(?:值)?(?![a-z])/iu},
 {source:'水样酸碱度',
   matrix:/水样|水体样本/u,reading:/酸碱度|ph(?:值)?(?![a-z])/iu}
];
function canonical(text){
  let value=text.normalize('NFKC').toLowerCase();
  for(const {source,matrix,reading} of equivalences){
    value=value.replace(new RegExp('(?:'+matrix.source+')(?:的)?(?:'+reading.source+')','giu'),source);
  }
  return value.replace(/成衣/g,'样衣').replace(/形变量/g,'变形量').replace(/针脚间距/g,'针距');
}
// A record can be annotated with identifiers. Other nouns (material,
// property, actor) still constrain which experiment produced the record.
function unannotated(text){
 return text.replace(/^(?:附带|标有|附有|带有|注明|带|标注)(?:(?:样本|样品|试样|实验|学员|小组)?(?:编号|序号|标识|日期|时间戳)(?:及|和|、)?){1,3}的(?=实测|测试|实验|测量|观察|检测|试验|过程)/u,'');
}
module.exports={canonical,unannotated};
