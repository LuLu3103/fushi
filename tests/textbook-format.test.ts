import { describe, expect, it } from "vitest";
import {
  endsWithSentenceBoundary,
  joinContinuation,
  looksLikeStandaloneHeading,
  mergeParagraphBlocks,
  startsProtectedBlock,
} from "../scripts/lib/textbook-format.mjs";

type Item = { text: string; type?: string; kind?: string };
const body = (...texts: string[]): Item[] => texts.map((text) => ({ type: "text", text }));

describe("textbook-format：教材正文段落合并", () => {
  it("把句中因换行/分栏切开的普通正文块合并为同一段", () => {
    expect(
      mergeParagraphBlocks(
        body(
          "肿瘤标志物（tumor marker，TM）是指特征性",
          "存在于恶性肿瘤细胞，由肿瘤细胞异常产生，或是宿主对肿瘤反应产生的物质。",
        ),
      ),
    ).toBe("肿瘤标志物（tumor marker，TM）是指特征性存在于恶性肿瘤细胞，由肿瘤细胞异常产生，或是宿主对肿瘤反应产生的物质。");

    expect(
      mergeParagraphBlocks(
        body(
          "癌基因是人类生命活动必不可少的，其",
          "正常功能是控制细胞生长、分化和凋亡，或者以不同的方式控制细胞生成和死亡。",
          "免疫监视与免疫逃逸：细胞恶变时它的表面就会出现新的抗原。",
        ),
      ),
    ).toBe(
      "癌基因是人类生命活动必不可少的，其正常功能是控制细胞生长、分化和凋亡，或者以不同的方式控制细胞生成和死亡。\n\n免疫监视与免疫逃逸：细胞恶变时它的表面就会出现新的抗原。",
    );

    expect(
      mergeParagraphBlocks(
        body(
          "20 世纪 70 年代调查资料显示，",
          "癌症已位居我国人口死亡原因的第三位，而某些省市居民的癌症死亡率已居各种死因的首位。",
        ),
      ),
    ).toBe("20 世纪 70 年代调查资料显示，癌症已位居我国人口死亡原因的第三位，而某些省市居民的癌症死亡率已居各种死因的首位。");
  });

  it("连续多个块被切开时，在句末标点处收口并继续合并", () => {
    expect(
      mergeParagraphBlocks(
        body(
          "射频消融治疗时，如果患者体能状态尚可，可考虑开展姑息",
          "性旁路手术，但需要充分评估患者的心肺功能；对于不能耐受手术的患者，",
          "应当给予最佳支持治疗。",
        ),
      ),
    ).toBe(
      "射频消融治疗时，如果患者体能状态尚可，可考虑开展姑息性旁路手术，但需要充分评估患者的心肺功能；对于不能耐受手术的患者，应当给予最佳支持治疗。",
    );

    expect(
      mergeParagraphBlocks(
        body(
          "……也可进入血液和其他体液。当肿瘤",
          "发生、发展时，这些物质明显异常，标示肿瘤存在，可用于肿瘤疗效观察、复发监测、预后评价。",
          "理想的肿瘤标志物应符合以下各项特征：①敏感度高。",
        ),
      ),
    ).toBe(
      "……也可进入血液和其他体液。当肿瘤发生、发展时，这些物质明显异常，标示肿瘤存在，可用于肿瘤疗效观察、复发监测、预后评价。\n\n理想的肿瘤标志物应符合以下各项特征：①敏感度高。",
    );
  });

  it("句末标点结尾不合并，真正的段落边界要保留", () => {
    for (const ending of ["。", "！", "？", "!", "?", "；", ";", "：", ":", "…", "。”", "。」", "。）", "。*", "。**", "。***"]) {
      expect(mergeParagraphBlocks(body(`这是上一段的开头和结尾${ending}`, "这是下一段的开头。"))).toBe(
        `这是上一段的开头和结尾${ending}\n\n这是下一段的开头。`,
      );
    }

    expect(endsWithSentenceBoundary("上一段结束。")).toBe(true);
    expect(endsWithSentenceBoundary("上一段结束。”")).toBe(true);
    expect(endsWithSentenceBoundary("上一段结束。***")).toBe(true);
    expect(endsWithSentenceBoundary("上一段结束”")).toBe(false);
    expect(endsWithSentenceBoundary("断层摄影（tomography）")).toBe(false);

    // 引号内的话没有说完：不是句末，可以续接。
    expect(
      mergeParagraphBlocks(
        body(
          "某些肿瘤细胞分化潜能随肿瘤生长发展进程逐渐由“全能”",
          "到“多能”，最后有向“单能”转变的趋向，如神经母细胞瘤可以分化为较成熟的神经节神经纤维瘤。",
        ),
      ),
    ).toBe("某些肿瘤细胞分化潜能随肿瘤生长发展进程逐渐由“全能”到“多能”，最后有向“单能”转变的趋向，如神经母细胞瘤可以分化为较成熟的神经节神经纤维瘤。");

    // 括号内是英文术语，句子在括号后还没结束。
    expect(
      mergeParagraphBlocks(
        body(
          "部分影像因与前后重叠而不能显示或显示不清，断层摄影（tomography）",
          "则可通过特殊的装置和操作获得某一选定层面上组织结构的影像。",
        ),
      ),
    ).toBe("部分影像因与前后重叠而不能显示或显示不清，断层摄影（tomography）则可通过特殊的装置和操作获得某一选定层面上组织结构的影像。");

    expect(
      mergeParagraphBlocks(
        body(
          "螺旋断层放射治疗系统（TOMO therapy）（图 9.2）",
          "是集 IMRT、IGRT、DGRT 于一体的肿瘤放射治疗设备。",
        ),
      ),
    ).toBe("螺旋断层放射治疗系统（TOMO therapy）（图 9.2）是集 IMRT、IGRT、DGRT 于一体的肿瘤放射治疗设备。");
  });

  it("列表项内部被切开的正文仍可合并（有句内标点 / 冒号说明是正文）", () => {
    expect(
      mergeParagraphBlocks(
        body("（2）用于中度癌痛的镇痛药物。当使用非阿", "片类镇痛药不能控制疼痛时，应选用弱阿片类药物。"),
      ),
    ).toBe("（2）用于中度癌痛的镇痛药物。当使用非阿片类镇痛药不能控制疼痛时，应选用弱阿片类药物。");

    expect(
      mergeParagraphBlocks(
        body("（3）脂溢性角化病：多发生于50岁以后，好", "发于面部，表面呈砂粒状，为脂溢性鳞屑。"),
      ),
    ).toBe("（3）脂溢性角化病：多发生于50岁以后，好发于面部，表面呈砂粒状，为脂溢性鳞屑。");
  });

  it("独立标题、列表与受保护的 Markdown 结构不会被粘到上一段", () => {
    expect(mergeParagraphBlocks(body("（一）检查方法", "钡餐造影能明确病变的部位、性质、范围及功能改变。"))).toBe(
      "（一）检查方法\n\n钡餐造影能明确病变的部位、性质、范围及功能改变。",
    );
    expect(mergeParagraphBlocks(body("1）原发肿瘤（T）", "Tx 原发肿瘤不能评价。"))).toBe(
      "1）原发肿瘤（T）\n\nTx 原发肿瘤不能评价。",
    );
    expect(mergeParagraphBlocks(body("CODOX-M", "CTX: 800mg/m^{2} 静脉注射，第1天。"))).toBe(
      "CODOX-M\n\nCTX: 800mg/m^{2} 静脉注射，第1天。",
    );
    expect(
      mergeParagraphBlocks(
        body("（五）Norton-Simon 剂量密集学说（Gompertzian 模型）", "然而，大多数实体瘤生长曲线并不符合对数细胞杀伤假说。"),
      ),
    ).toBe("（五）Norton-Simon 剂量密集学说（Gompertzian 模型）\n\n然而，大多数实体瘤生长曲线并不符合对数细胞杀伤假说。");

    const protectedNext = [
      "1. 消化系统",
      "1、适应范围",
      "（1）口服给药。口服为最常见的给药途径。",
      "一、总论",
      "① 第一条。",
      "1）前视式 是目前使用最广泛的一种内镜。",
      "- 项目一",
      "* 项目二",
      "### 小标题",
      "**粗体说明**",
      "> 引文",
      "| 表头 | 表头 |",
      "$$\nx\n$$",
      "```\ncode\n```",
      "表 3.1 常见的肿瘤标志物",
      "图 4.7 肿瘤的形态",
      "续表 3.1",
      "视频 4",
      "TNM 分期的优点是规范。",
      "N3a 同侧锁骨下淋巴结转移。",
      "Tx 原发肿瘤无法评价。",
      "注：本表仅用于说明。",
    ];
    const prev = "上一段的文字显然还没有说完并且没有任何句末标点";
    for (const next of protectedNext) {
      expect(mergeParagraphBlocks(body(prev, next))).toBe(`${prev}\n\n${next}`);
      expect(startsProtectedBlock(next)).toBe(true);
    }
  });

  it("表格、公式、小标题等非正文块不参与合并", () => {
    const items: Item[] = [
      { type: "text", text: "相关的检查方法与临床意义详见下表所示" },
      { type: "table", text: "| 项目 | 值 |" },
      { type: "text", text: "以及后续治疗中需要重点评估的指标包括" },
      { type: "interline_equation", text: "$$x$$" },
      { type: "text", text: "上述公式中各项参数的意义与计算方法如下" },
      { type: "subheading", text: "#### 小结" },
      { type: "text", text: "综上所述，临床实践中需要结合多方面的证据。" },
    ];
    expect(mergeParagraphBlocks(items)).toBe(items.map((item) => item.text).join("\n\n"));
  });

  it("不把 TNM 分期行、分期表和病理编码名单并入正文", () => {
    expect(
      mergeParagraphBlocks(
        body(
          "乳腺癌区域淋巴结转移的临床证据显示同侧锁骨上淋巴结转移",
          "N3a 同侧锁骨下淋巴结转移。",
        ),
      ),
    ).toBe("乳腺癌区域淋巴结转移的临床证据显示同侧锁骨上淋巴结转移\n\nN3a 同侧锁骨下淋巴结转移。");

    const rows = ["0 期 Tis N0 M0", "I 期 T1a N0 M0", "ⅡA期 T1b,T2 N0 M0", "ⅢA期 T1～T3 N1 M0"];
    expect(
      mergeParagraphBlocks(
        body("不同分期的组合及对应的治疗策略包括", ...rows, "以上分期需要结合病理结果综合判断。"),
      ),
    ).toBe(["不同分期的组合及对应的治疗策略包括", ...rows, "以上分期需要结合病理结果综合判断。"].join("\n\n"));

    const names = ["霍奇金淋巴瘤", "弥漫大 B 细胞淋巴瘤 9680/3", "结外边缘区 B 细胞淋巴瘤 9699/3"];
    expect(
      mergeParagraphBlocks(body("恶性淋巴瘤的常见病理类型包括以下这些", ...names)),
    ).toBe(["恶性淋巴瘤的常见病理类型包括以下这些", ...names].join("\n\n"));
  });

  it("连续多块都找不到句末标点时按名单/表格保守处理，不合并", () => {
    const entries = ["结内边缘区淋巴瘤", "滤泡淋巴瘤", "套细胞淋巴瘤", "弥漫大 B 细胞淋巴瘤"];
    expect(mergeParagraphBlocks(body("恶性淋巴瘤的常见病理类型包括以下这些", ...entries))).toBe(
      ["恶性淋巴瘤的常见病理类型包括以下这些", ...entries].join("\n\n"),
    );
  });

  it("中英文拼接不多空格也不丢空格", () => {
    expect(
      mergeParagraphBlocks(
        body(
          "受体的基因激活后可以建立起一个自分泌体系（autocrine system），能直接引起",
          "T 细胞的增生；GM-CSF 作用于巨噬细胞，使其产生 IL-1。",
        ),
      ),
    ).toBe("受体的基因激活后可以建立起一个自分泌体系（autocrine system），能直接引起T 细胞的增生；GM-CSF 作用于巨噬细胞，使其产生 IL-1。");

    expect(
      mergeParagraphBlocks(
        body("……中国成年男女性吸烟率分别为", "66.94% 和 4.19%，被动吸烟率高达 53.48%。"),
      ),
    ).toBe("……中国成年男女性吸烟率分别为66.94% 和 4.19%，被动吸烟率高达 53.48%。");

    expect(
      mergeParagraphBlocks(
        body("最初的人体试验是随机对照试验(randomized", "controlled trial, RCT)。好的临床研究需要提出临床问题。"),
      ),
    ).toBe("最初的人体试验是随机对照试验(randomized controlled trial, RCT)。好的临床研究需要提出临床问题。");

    expect(
      mergeParagraphBlocks(
        body("应用计算机断层成像（computed tomography,", "CT）评估病灶范围。"),
      ),
    ).toBe("应用计算机断层成像（computed tomography, CT）评估病灶范围。");

    expect(
      mergeParagraphBlocks(
        body("机体中多种细胞因子如白介素（IL-", "12、IL-15、IL-18）以及粒细胞集落刺激因子。"),
      ),
    ).toBe("机体中多种细胞因子如白介素（IL-12、IL-15、IL-18）以及粒细胞集落刺激因子。");

    expect(
      mergeParagraphBlocks(
        body("细胞周期蛋白依赖性激酶（CDK）", "4/6 抑制剂能够阻断细胞周期。"),
      ),
    ).toBe("细胞周期蛋白依赖性激酶（CDK）4/6 抑制剂能够阻断细胞周期。");

    expect(
      mergeParagraphBlocks(
        body("该病具有独特的遗传学特征，可检出", "Ig 基因重排。"),
      ),
    ).toBe("该病具有独特的遗传学特征，可检出Ig 基因重排。");

    expect(
      mergeParagraphBlocks(
        body("该病可发生于各个年龄组，平均患病年龄为", "43.7 岁，30 岁以前发病率和死亡率较低。"),
      ),
    ).toBe("该病可发生于各个年龄组，平均患病年龄为43.7 岁，30 岁以前发病率和死亡率较低。");

    expect(joinContinuation("randomized", "controlled")).toBe("randomized controlled");
    expect(joinContinuation("“全能”", "到“多能”")).toBe("“全能”到“多能”");
    expect(joinContinuation("（IL-", "12）")).toBe("（IL-12）");
    expect(joinContinuation("（CDK）", "4/6")).toBe("（CDK）4/6");
    expect(startsProtectedBlock("43.7 岁，平均患病年龄")).toBe(false);
    expect(startsProtectedBlock("T 细胞")).toBe(false);
  });

  it("标题识别与受保护前缀的基本判定", () => {
    expect(looksLikeStandaloneHeading("（一）检查方法")).toBe(true);
    expect(looksLikeStandaloneHeading("1. 消化系统")).toBe(true);
    expect(looksLikeStandaloneHeading("CODOX-M")).toBe(true);
    expect(looksLikeStandaloneHeading("癌基因是人类生命活动必不可少的，其")).toBe(false);
    expect(startsProtectedBlock("$$")).toBe(true);
    expect(startsProtectedBlock("表 14.7 涎腺肿瘤组织学分类")).toBe(true);
    expect(startsProtectedBlock("TNM 分期")).toBe(true);
  });
});
