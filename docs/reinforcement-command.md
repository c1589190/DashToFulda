# 总参分配入场兵牌

增援正式到场、兵牌已归己方总部后，在正式命令收单阶段由总部使用现有 MCP `action_record`。例如，蓝方总参把第 1 骑兵师交给北德席，可提交以下参数。

```json
{
  "operationId": "blue-hq-transfer-1cd-240",
  "stage": "orders",
  "seat": "blue:hq",
  "candidate": {
    "kind": "transfer",
    "units": [],
    "transfer": { "nodeId": "NATO-US1CD", "toSeat": "blue:northag" }
  }
}
```

1. `nodeId` 用母建制 ID。目标可为同阵营 `fulda`、`northag` 或 `hq` 席。红方使用 `red:hq` 及红方受领席。场外单位及其下属节点、敌方节点与跨阵营调拨均被拒绝。
2. 本席 DM 调用 `action_confirm`，传入新的 `operationId`、登记返回的 `intakeId` 和 `expectedVersion`（登记结果的 `version`）。改稿后重新确认。
3. 六席收齐后按原流程 `round_freeze`、试算、签署、`round_publish`。轮末正式提交后受领席从下一轮发令。调拨只改变作战指挥权，保留永久上级、兵牌位置和库存。

每席每轮只能确认一张正式命令，现有调拨命令一次指定一个节点。总部如需收回兵牌，可在后续轮次将 `toSeat` 改回己方总部并使用新的操作编号。
