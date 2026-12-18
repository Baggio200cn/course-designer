module.exports=()=>({
 space:'sandbox',course:'files',version:'files-v1',school:'lab',risk:'low',minutes:45,lesson:1,
 approvedPacks:['demonstration@1','inquiry@1','critique@1','schoolFive@1'],
 knowledge:[{id:'k',version:'1',title:'重名处理',source:'合成文件规范第1条',prerequisiteIds:[],disposition:'required'}],
 prior:'novice',
 assessment:{kind:'practical',actor:'learner',independent:true,operation:'整理',object:'文件',artifact:'整理清单、异常清单、处置理由与同批操作记录',criterion:'原件丢失 0，重复 0，理由须人工核验'},
 work:{id:'w',version:'1',goal:'独立归档',context:'含缺日期和同名文件的陌生批次',points:['k'],kind:'practical',operation:'整理',object:'文件',artifact:'整理清单、异常清单、处置理由与同批操作记录',criterion:'原件丢失 0，重复 0，理由须人工核验'}
});
