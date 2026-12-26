/** 保持 R1 旧写法：未识别的用途在地面核损中按双方损失执行。 */
export function r1DiceEffect(value: string) {
  switch (value.toLowerCase()) {
    case "advance": case "speed": case "推进": return "advance";
    case "attacker-loss": case "attacker": return "attacker";
    case "defender-loss": case "defender": return "defender";
    default: return "loss";
  }
}
