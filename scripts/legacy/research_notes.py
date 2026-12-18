"""Public-source notes and unit-specific conflict records."""

WEB_REFERENCES = [
    {
        "scope": "soviet",
        "title": "FM 100-2-3 The Soviet Army: Troops, Organization and Equipment",
        "url": "https://irp.fas.org/doddir/army/fm100-2-3.pdf",
        "use": "1980年代苏军坦克师/摩步师团营连排结构与装备口径对照",
    },
    {
        "scope": "soviet",
        "title": "CIA, Organizational Changes in Soviet Tank and Motorized Rifle Divisions (1975-80)",
        "url": "https://www.cia.gov/readingroom/docs/DOC_0000969829.pdf",
        "use": "1975-80年苏军师团编制调整的年份边界，避免把后期满编表倒填到1980年8月",
    },
    {
        "scope": "soviet",
        "title": "Fire and Fury, Soviet TO&Es 1980-89 v1.9",
        "url": "https://www.fireandfury.com/orbats/modcwsov.pdf",
        "use": "用于核对1980年代苏军师、团、营、连、排的层级模板",
    },
    {
        "scope": "nva",
        "title": "Gliederung der NVA-Land-SK in den 1980er Jahren (fmkp946)",
        "url": "https://www.fmkp946.de/images/content/Gliederung%20der%20NVA-Land-SK%20in%20den%201980er%20Jahren.pdf",
        "use": "东德NVA摩步师/装甲师团营结构对照",
    },
    {
        "scope": "nva",
        "title": "Fire and Fury, East German TO&Es 1980-1989 v1.3",
        "url": "https://www.fireandfury.com/orbats/modcweastgerman.pdf",
        "use": "东德团营连排与一BMP/两BTR团的估算拆分模板",
    },
    {
        "scope": "nva",
        "title": "4. Mot.-Schützendivision / 7. Panzerdivision (Wikipedia; ww2.dk; erfurt-web.de)",
        "url": "https://de.wikipedia.org/wiki/4._Mot.-Sch%C3%BCtzendivision_(NVA)",
        "use": "核对1980年4MSD/7PD团号与驻区；与旧牌番号冲突时保留旧牌并记录",
    },
    {
        "scope": "us",
        "title": "Fire and Fury, USA 1980s TO&Es v2.7",
        "url": "http://www.fireandfury.com/orbats/modcwus.pdf",
        "use": "美军装甲/机械化师、装甲骑兵团、营连排模板",
    },
    {
        "scope": "us",
        "title": "US Army, The Army of Excellence: The Development of the 1980s Army",
        "url": "https://history.army.mil/portals/143/Images/Publications/catalog/69-4-1.pdf",
        "use": "区分1980年ROAD编制与1982年后Division 86/AOE编制",
    },
    {
        "scope": "us",
        "title": "USAREUR Units — 11th Armored Cavalry Regiment / 2nd Armored Cavalry Regiment",
        "url": "https://usarmygermany.com/Units/ArmoredCav/USAREUR_11thACR.htm",
        "use": "核对装甲骑兵中队、团部与驻德沿革；与旧牌123辆/41辆中队口径冲突另记",
    },
    {
        "scope": "us",
        "title": "11th ACR Squadron Tank Transition (eaglehorse.org)",
        "url": "https://www.eaglehorse.org/home_station/hidden_stories/80s/tanks_1980s/tanks_1980s.htm",
        "use": "1978年1/2中队换装36辆M60A1的旁证，说明1980年8月实有不完全等于旧牌总数",
    },
    {
        "scope": "frg",
        "title": "Bundeswehr Heeresstruktur 4 (1980) — PzGrenBtl 1980 / Panzerbataillon 83 / Wikipedia",
        "url": "http://www.panzer-modell.de/referenz/gliederung/stan/bw_pzgrenbtl80.htm",
        "use": "西德装甲掷弹兵营、坦克营、旅及师模板",
    },
    {
        "scope": "british",
        "title": "Fire and Fury, British Orders of Battle & TO&Es 1980-1989 v4.5",
        "url": "https://www.fireandfury.com/orbats/modcwbritish.pdf",
        "use": "1980年英军装甲师特遣队、装甲团与机步营模板",
    },
    {
        "scope": "british",
        "title": "Hansard, BAOR (16 December 1980)",
        "url": "https://api.parliament.uk/historic-hansard/written-answers/1980/dec/16/baor",
        "use": "确认1981年1月1日恢复旅名，1980年8月仍为特遣队架构",
    },
    {
        "scope": "belgian",
        "title": "Fire and Fury, Belgian TO&Es; Belgian parliamentary record 1980",
        "url": "http://www.fireandfury.com/orbats/modcwbelgian.pdf",
        "use": "比军1980年旅营连排模板与第16师两旅驻德结构",
    },
    {
        "scope": "dutch",
        "title": "ORBAT85, Royal Netherlands Army 1978-80 organisation",
        "url": "https://www.orbat85.nl/reference/unit-organisation-and-equipment.html",
        "use": "荷军第4师、第1军及旅营连排模板",
    },
]

CONFLICTS: dict[str, list[str]] = {
    "NATO-11ACR": [
        "旧版H+0母账 M60A1=123（按3个装甲骑兵中队均分41辆/中队）；旧版《第一梯队_编成与装备.md》写32辆/中队（合计96），与母账不一致。",
        "公开团史线索称1978年6月第1、第2中队各以36辆M60A1替换54辆M551；未找到1980年8月逐中队点验表。本表为对账采用母账123/3=41，不将36或32作为H+0正式库存。",
        "旧牌列“航空中队、支援中队”，公开资料指出1980年仍属H-series，正式航空/支援中队为1986年后AOE编制；本表按旧牌名称保留并标注为估算性编组。",
    ],
    "NATO-2ACR": [
        "公开资料确认1980年2ACR辖3个地面装甲骑兵中队，每中队含3个骑兵连、1个坦克连和1个155毫米榴弹炮连；旧牌总数123辆M60A1与11ACR相同。",
        "公开叙述对骑兵连坦克数有12辆/连与连内多排等不同口径，无法与旧牌41辆/中队精确互证；采用旧母账123辆/3=41作为对账值。",
        "旧版数据.json men=14760，远高于同型装甲骑兵团约4,500人的量级，疑为旧牌显示/录入口径异常；legacy-extract保留旧值，formation人员分摊仅作估算，待GM裁定。",
    ],
    "NATO-3AD": [
        "旧版H+0母账 M60A1/A3=348、M113=350；若按1980年代六坦克营口径，348=6×58。",
        "公开研究指出1980年美陆军仍处ROAD向Division 86过渡期，旧式坦克营常见54辆（3连×17+营部3），六坦克营/58辆属1980年代初新制讨论；旧版《第一梯队》旅分项116/58/58仅232辆，与348不一致。",
        "本表为对账采用母账348及6×58估算，营连排数量为模板拆分，不代表1980年8月历史点验；历史实有与编制切换月份待裁。",
    ],
    "NATO-8ID": [
        "旧牌列第1、2、3旅及第4旅/Brigade-76（四个机动旅）；公开资料对冷战后期8ID常记三个机动旅加航空旅，并称该师曾辖六机步营/五坦克营。",
        "旧版《第一梯队》给出旅分项坦克58/58/58/86、M113 108/108/108/156，合计260/480与母账一致；本表保留旧版四旅与分项，把第4旅的86/156按估算细分，历史旅数与1980年8月实际待裁。",
    ],
    "WP-7GTD": [
        "旧牌总坦克含T-62 224、T-64A 94、PT-76 15（合计333）；1979年有混编记录，分团比例不详。",
        "本表按坦克师标准团营权重估算分配T-62/T-64并按两栖侦察坦克把PT-76归侦察分队，未声称各团换装完成。",
    ],
    "WP-4MSD": [
        "旧牌下级写“第4、第5、第6摩步团”；公开NVA资料（Wikipedia/ww2.dk）记4MSD为MSR-22/23/24、PR-4，其中MSR-23为BMP-1团、MSR-22/24为BTR-60团。",
        "按规范保留旧牌名称与ID，不把MSR-22/23/24直接改写成旧牌名；BMP-1与BTR-60按“一BMP团+两BTR团”估算分配给旧牌第4/5/6团，具体对应待核。",
    ],
    "WP-11MSD": [
        "旧牌下级为“第11、12、13摩步团、第11坦克团、第11炮兵团、第11防空导弹团”；公开NVA资料对团号与驻区另有细目。",
        "保留旧牌名称与ID；BMP/BTR按一BMP团+两BTR团估算拆分，历史对应与1980年8月实有未核。",
    ],
    "WP-7PD": [
        "旧牌下级写“第7、第8、第9坦克团、第7摩步团…”；公开资料（Wikipedia/ww2.dk/fmkp946）记7PD为PR-14/15/16、MSR-7等。",
        "保留旧牌名称与ID，未把PR-14/15/16倒填为旧牌番号；装备总数按旧牌187/330等数值拆分。",
    ],
    "WP-8MSD": [
        "旧牌子项为第27/28/29摩步团、第8坦克团等；公开档案与地方史确认师部什未林，第29团1980年移防普罗拉/哈格诺。",
        "旧牌到货/驻区说明较略，本表保留旧牌名称，BMP/BTR按NVA同类师一BMP+两BTR结构估算，团番号与当月驻区待核。",
    ],
    "NATO-2PGD": [
        "旧牌H+0装备为整牌到位量（如Leopard 1 151、Marder 171），数值明显低于旧版plan的220/250（约65%动员率）；不能把plan满编数当作H+0库存。",
        "本表仅拆H+0母账151/171等到旅营连排，并注明满编计划另见旧版plan；部署与动员比例按旧牌str=65/96h记录，是否采用需GM裁定。",
    ],
    "NATO-5PD": [
        "旧牌H+0为60%动员到位量（Leopard 1 202、Marder 126），旧版plan为320/200；本表只拆H+0母账，未把plan倒填入实编。",
    ],
    "NATO-12PD": [
        "旧牌H+0为55%动员到位量（Leopard 1 185、Marder 116），旧版plan为320/200；本表只拆H+0母账，未把plan倒填入实编。",
    ],
    "NATO-UK1AD": [
        "旧牌把装甲团A/B作为占位各74辆Chieftain、机步营1–3各48辆FV432；公开英国议会/研究资料只支持1980年8月两特遣队框架，未给出各团营确切番号与实有数。",
        "203毫米牵引重炮、师属防空/工兵清单在旧牌中空项，本表按BAOR装甲师模板补列估算并保留待核。",
    ],
    "NATO-3ID": [
        "旧牌仅列第1/2/3旅+师炮兵；公开资料对1980年美军第3步兵师的具体营数与装备有年份差异，本表按旧牌母账246坦克/455 M113按编制模板拆分，不声称逐营点验。",
        "旧版数据.json men=31320，约为同类机械化师18000人的1.7倍，疑为旧数据口径/重复；legacy-extract保留旧值，人员分摊仅作估算，待GM裁定。",
    ],
}
