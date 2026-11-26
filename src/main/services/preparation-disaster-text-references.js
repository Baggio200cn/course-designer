'use strict';

// Discovery metadata only. The reader must fetch the document and verify a relevant body passage.
const references = [
  {
    "id": "lightning",
    "useNote": "核对雷雨时室内与户外的避险位置。儿童情境由教师组织，只选与位置判断相关的文字。",
    "publisher": "北京市西城区红十字会栏目（来源：中国红十字会训练中心）",
    "title": "应急救护科普｜遇到雷雨怎么办？",
    "url": "https://www.bjxch.gov.cn/zt/kpzc/xxxq/pnidpv959985.html",
    "aliases": [
      "雷电",
      "雷雨"
    ],
    "section": [
      "远离门窗",
      "躲入有防雷设施",
      "停止户外球类"
    ]
  },
  {
    "id": "rain",
    "useNote": "核对暴雨伴雷或城市内涝的场景差异。根据本题灾种选正文段，不采用视频、预警时效或成人操作。",
    "publisher": "国家应急广播",
    "title": "暴雨科普知识库",
    "url": "https://www.cneb.gov.cn/kepuku/ziranzaihai/qixiangzaihai/baoyu/",
    "aliases": [
      "雷雨",
      "雷电",
      "暴雨",
      "内涝",
      "灾害避险"
    ],
    "section": [
      "尽快进入室内避雨",
      "不要贸然涉水"
    ]
  },
  {
    "id": "school-drill",
    "useNote": "核对学校组织疏散演练前的说明、路线、分工与事后评价；课堂口令是教师改编。",
    "publisher": "教育部办公厅",
    "title": "中小学幼儿园应急疏散演练指南",
    "url": "https://hudong.moe.gov.cn/srcsite/A06/s3325/201402/t20140225_164793.html",
    "aliases": [
      "课堂模拟",
      "躲、护、报",
      "疏散路线",
      "校园避险",
      "演练方案",
      "疏散演练"
    ],
    "section": [
      "让师生明确演练",
      "合理划定学校",
      "填写评价表"
    ]
  },
  {
    "id": "primary-report",
    "useNote": "核对本校案例中学生首先发现事件时向班主任报告、后续由教职员工处理的分工。",
    "publisher": "济宁市观音阁小学（济宁市人民政府公开）",
    "title": "学生在校突发安全事件应急预案",
    "url": "https://www.jining.gov.cn/art/2026/4/28/art_82722_2803479.html",
    "aliases": [
      "躲、护、报",
      "躲护报",
      "学生报告",
      "课堂模拟"
    ],
    "section": [
      "学生为第一发现人时"
    ]
  },
  {
    "id": "school-plan",
    "useNote": "分别核对原校的分灾种条款、通讯联络组的报告职责或演练计划；按所选课堂主题定位相应条款。",
    "publisher": "微山县实验中学教育集团（济宁市人民政府公开）",
    "title": "突发事件应急预案",
    "url": "https://www.jining.gov.cn/art/2026/4/21/art_89367_2927989.html",
    "aliases": [
      "灾害避险",
      "避险判断",
      "校园避险",
      "校园应急",
      "演练方案",
      "应急报告",
      "续报"
    ],
    "section": [
      "待主震结束后",
      "起草事件报告",
      "演练应制定详细的演练方案"
    ]
  },
  {
    "id": "community-report",
    "useNote": "核对社区首报、核实后续报及授权报送主体，或核对风险点与责任人。课堂填写练习采用虚构数据。",
    "publisher": "应急管理部编制（白银市平川区人民政府公开）",
    "title": "村（社区）应急预案的基本框架是什么？（83—86）",
    "url": "https://www.bypc.gov.cn/zfxxgk/bmdwxzjd/xzjd/xpljdbsc/fdzdgknr/yjxx/art/2024/art_3e74cbbdeceb40c6b64c68e6ac9ced0b.html",
    "aliases": [
      "应急报告",
      "信息报送",
      "首报",
      "续报",
      "社区避险",
      "风险辨识",
      "社区应急预案"
    ],
    "section": [
      "首报要快",
      "主要风险点位",
      "指定人员"
    ]
  },
  {
    "id": "family-plan",
    "useNote": "核对家庭成员共同商量集合处和联络方式的思路；课堂用虚构资料，实际地点由家庭和当地预案确定。",
    "publisher": "镶黄旗人民政府应急办",
    "title": "家庭应急四步走",
    "url": "https://www.nmxhq.gov.cn/nmxhq/zwgk/xxgk/zfxxgkml/yjgl/yjcs/2023062512014235914/",
    "aliases": [
      "家庭避险",
      "家庭应急",
      "家庭方案",
      "家庭成员"
    ],
    "section": [
      "家庭成员集合处",
      "家庭紧急联络人",
      "讨论和完善家庭应急方案"
    ]
  },
  {
    "id": "beijing-weather",
    "publisher": "北京市突发事件应急委员会办公室",
    "title": "北京市气象灾害预警信号公众防护指引",
    "url": "https://www.beijing.gov.cn/zhengce/zhengcefagui/202504/t20250409_4061131.html",
    "aliases": [
      "雷电",
      "雷雨",
      "雷电避险"
    ],
    "section": [
      "关好并远离门窗",
      "远离高地和树木"
    ],
    "useNote": "仅取第二节雷电防护文字，用于讨论人在室内或户外的位置选择。预警制度适用于北京，儿童不操作电源。"
  },
  {
    "id": "fuzhou-primary",
    "publisher": "福州市鼓楼区教育局",
    "title": "鼓一教育集团开展地震安全疏散演练活动",
    "url": "https://www.gl.gov.cn/xjwz/zwgkml/zdlyxxgk/jyxx/xyaq/202503/t20250305_4984670.htm",
    "aliases": [
      "躲、护、报",
      "课堂模拟",
      "地震避险",
      "防震演练"
    ],
    "section": [
      "第一阶段的室内避震动作",
      "到达安全区域后"
    ],
    "useNote": "小学演练实录可区分课堂避险、教师组织疏散、集合后老师点名报告。这里的动作仅用于地震情境。"
  },
  {
    "id": "lingchuan-report",
    "publisher": "陵川县教育局",
    "title": "陵川县教育系统突发公共事件应急预案",
    "url": "https://xxgk.lczf.gov.cn/gzbm/lcjyj/fdzdgknr/ywjyly/gknr/xyaq/202601/t20260126_2312836.shtml",
    "aliases": [
      "应急报告",
      "首报",
      "续报",
      "报告要素",
      "终报"
    ],
    "section": [
      "首报要素包括",
      "续报要素包括",
      "终报要素包括"
    ],
    "useNote": "第5.1.3节可比较三类报告的时序、资料和用途。当地主管部门的报送时限不移作学生任务。"
  },
  {
    "id": "xingzhi-report",
    "publisher": "济宁高新技术产业开发区行知学校",
    "title": "校园安全应急预案",
    "url": "https://www.jining.gov.cn/art/2026/5/9/art_87853_2934931.html",
    "aliases": [
      "报告要素",
      "应急报告",
      "续报",
      "调查评估"
    ],
    "section": [
      "要及时续报有关情况",
      "报告内容主要包括时间",
      "由学校会同有关部门"
    ],
    "useNote": "校本预案支持核对信息来源、变化和已采取的措施。学校对外报告及联合调查职责由成人岗位承担。"
  },
  {
    "id": "quake-evaluation",
    "publisher": "湖南省教育厅公开《中小学校地震应急避险疏散演练指南》全文",
    "title": "中小学校地震应急避险疏散演练指南",
    "url": "https://jyt.hunan.gov.cn/jyt/sjyt/xxgk/yjgl/202601/t20260106_33887548.html",
    "aliases": [
      "演练方案",
      "地震演练",
      "应急报告",
      "复盘",
      "演练总结",
      "避险方案"
    ],
    "section": [
      "各环节衔接情况及发现的问题",
      "演练存在的问题及改进要求"
    ],
    "useNote": "第九章与附录支持从观察记录形成改进意见，适用于地震疏散演练。附录是待填写的示范模板。"
  },
  {
    "id": "wangyirong-plan",
    "publisher": "烟台王懿荣高级中学",
    "title": "王懿荣高级中学突发事故灾难类公共事件专项应急预案",
    "url": "https://www.yantai.gov.cn/art/2025/7/15/art_73649_3277968.html",
    "aliases": [
      "应急报告",
      "避险方案",
      "预案修订",
      "复盘"
    ],
    "section": [
      "对管理上的薄弱环节进行整改",
      "完善信息传输渠道"
    ],
    "useNote": "公开高中校本预案第七章支持追踪问题和修订程序，第八章说明信息传递职责。只选与本课相符的条款。"
  }
];

// Teaching themes are search aids. Course-specific point IDs and decisions belong to the teacher's plan.
const pointMap = [
  {
    "level": "小学",
    "theme": "雷电避险",
    "referenceIds": [
      "lightning",
      "rain",
      "beijing-weather"
    ]
  },
  {
    "level": "小学",
    "theme": "课堂模拟与向成人报告",
    "referenceIds": [
      "school-drill",
      "primary-report",
      "lightning",
      "fuzhou-primary"
    ]
  },
  {
    "level": "初中",
    "theme": "比较灾情与避险选择",
    "referenceIds": [
      "rain",
      "school-plan",
      "beijing-weather",
      "fuzhou-primary"
    ]
  },
  {
    "level": "初中",
    "theme": "情境报告与信息要素",
    "referenceIds": [
      "community-report",
      "school-plan",
      "lingchuan-report",
      "xingzhi-report"
    ]
  },
  {
    "level": "高中",
    "theme": "避险方案",
    "referenceIds": [
      "school-drill",
      "school-plan",
      "community-report",
      "family-plan",
      "quake-evaluation",
      "wangyirong-plan"
    ]
  },
  {
    "level": "高中",
    "theme": "应急报告方案与复盘",
    "referenceIds": [
      "community-report",
      "school-plan",
      "school-drill",
      "lingchuan-report",
      "quake-evaluation",
      "wangyirong-plan"
    ]
  }
];

module.exports = { references, pointMap };
