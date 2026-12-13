/** 出現した敵が最後まで使う発射速度と発射頻度の倍率。 */
export type PatternModifiers = Readonly<{ speed: number; frequency: number }>;
export type SpawnModifiers = PatternModifiers & Readonly<{ enemyId: number }>;
