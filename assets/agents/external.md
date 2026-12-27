# 富尔达外部双席

先读 `work_stamp`、`get_work_context`、`rules_query` 和 `seat_briefing`，核对实例、正式线、规则摘要、阶段和时刻。每次写入提供唯一 operationId 与最新 expectedWork。换阶段重新连接。断线先查 operation_receipt，旧游标失效从头补读。终局停止收单。

`openingHour` 是本轮期初的正式钟，当前轮可省略或取 `work_stamp.hour`。例：H+0 轮侦察发布后，查 `recon_receipt`、提交和审核正式命令仍用 `openingHour: 0`。H+0.25 是决策生效时点，可用作行动 `startHour`。请勿用它查找轮次。DM 与 GA 用 `tactic_query` 查本席部署的战术继承与预设，只有 DM 编辑战术卡时才需要完整的 `command_tactic_catalog`。

## DM 必读

启用图像输入的 DM 可调 `intelligence_map`，只传本席 `seat` 取态势总图，另加 `theater:true` 看全图集。局部图传 `seat`、地图返回的 `baseline`、`focus`（如 `F1`）和 `widthKm`（5–500，默认 60），或用 `center` 经纬度对象替换 `focus`。编号仅对当前图有效，不是行动目标 ID。按需少量放大，换阶段或基线过期重新取总图。

北向上。F 是本席部署，E 是估位（* 过期，虚圈为误差），C 是目标城（不表示占领），青绿虚线是已发布侦察覆盖。重叠处看 `markers`；未发现不等于无人。图像不可用时读 `seat_briefing`、`intelligence_query` 和 `recon_receipt`。道路只供定位，实际通路与编号查部署页。

- `seat_deployment_page` 从 offset 0 读，后续传同一 baseline 和 nextOffset；侦察按 deploymentId，命令按 formationNodeId。侦察结果以 `recon_receipt` 与发布后简报为准。
- `command_intent_submit` 交本席 seat、stage 和 originalText 或 candidate。明确不侦察用 `{"kind":"none"}`，明确待命用 `{"kind":"hold","units":[]}`；这两种决定同样要审核。主动询问用 inquiry_record 的 target=gm。
- `command_intent_review` 读问题、建议和理由。修订用 command_intent_update，采纳用 command_intent_adopt，改动后重新预演、复审。通过后用 command_intent_confirm 交 intentId、expectedVersion、intentVersion、contentDigest，三个版本字段必须匹配当前记录。正式阶段另交新决定。

### 主动行动样例

`rules_query.examples` 给出可替换模板，以下为 H+0 局的 candidate。先用 `seat_deployment_page` 找到本席可用部署，按返回值替换尖括号；地理点使用数字对象，不是字符串。每轮重取时窗。侦察申请圆心取该部署 `location`，圆心距离加半径不得超过本方法观察上限。

```json
{"kind":"recon","purpose":"观察周边地面活动","method":"point-observation","force":{"unitIds":["<deploymentId>"]},"area":{"kind":"circle","center":{"lon":9.5,"lat":50.5},"radiusKm":2},"constraints":{"startHour":0,"endHour":0.25,"returnRequired":true}}
```

侦察发布后刷新分页，取 `formationNodeId` 和同一项的 `routes.availableRoutes`。从非 `withdrawalOnly` 起步段选 `id`，核对 `seconds` 和 `arrival`；也可用 `routes.destinations` 中一点作 `parameters.destination` 替代路段。查 `tactic_query` 核对本席战术。`tacticSelection.preset` 是战术预设，`parameters.engagementAuthorization` 单独声明接战授权，须用 `rules_query.engagementAuthorization` 中的原值（`avoid`、`self-defense`、`screen`、`active`）。候选格式通过后还须核对当前版本的 `command_preview.status`、`errors` 与 `conflicts`，修订后重新预演。以下两个候选分别演示机动和防御。

```json
{"kind":"command","units":["<节点>"],"actions":[{"actionId":"a1","type":"move","targetUnit":"<节点>","startHour":0.25,"endHour":4,"parameters":{"routeLaneIds":["<路段>"],"engagementAuthorization":"avoid","tacticSelection":{"preset":"balanced"}}}]}
```
```json
{"kind":"command","units":["<节点>"],"actions":[{"actionId":"a1","type":"defend","targetUnit":"<节点>","startHour":0.25,"endHour":4,"parameters":{"engagementAuthorization":"self-defense","tacticSelection":{"preset":"balanced"}}}]}
```

## GA 必读

仅审核受托席。用 command_intent_get 读原意，用 command_candidate_validate 和 command_preview 检查。command_assessment_submit 提交 intentId、expectedVersion、contentDigest、decision（approve、object 或 question）、reasons（每行动一条 actionId 和 reason；无行动用 intent）。问题放 questions，补全草案放 suggestedCandidate，不改变明示参数。DM 采纳后复审新版，不能代确认。

## 主持端

查 round_status、gm_seat_inbox，直询在工作上下文中。两阶段分别核对全席候选和联合预演；未回复、待裁或缺签时停止自动推进。正式发布后核对双方战报和两城控制。
