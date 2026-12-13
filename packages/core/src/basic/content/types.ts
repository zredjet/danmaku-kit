/** basic core が直接扱う難易度。 */
export type Difficulty = "normal" | "hard";

/** `Difficulty` の実行時一覧。validator は未検証の値をこの一覧で判定する。 */
export const KNOWN_DIFFICULTIES = Object.freeze(["normal", "hard"] as const satisfies readonly Difficulty[]);

/** 未検証の値が basic core の難易度かを判定する。 */
export function isKnownDifficulty(value: unknown): value is Difficulty {
  return (KNOWN_DIFFICULTIES as readonly unknown[]).includes(value);
}

/**
 * optional module の feature 名（canonical feature order）。
 *
 * `enabledFeatures` は `createDanmakuCore()` に module が渡された feature だけを受け付ける（design 20）。
 */
export const KNOWN_ENABLED_FEATURES = Object.freeze(["bomb", "graze", "affinity", "rank", "pickup", "advancedScoring", "boss"] as const);
export type EnabledFeature = (typeof KNOWN_ENABLED_FEATURES)[number];

/** 自機定義の namespace 付き ID。 */
export type PlayerId = `player.${string}`;
/** ステージ定義の namespace 付き ID。 */
export type StageId = `stage.${string}`;
/** 敵定義の namespace 付き ID。 */
export type EnemyId = `enemy.${string}`;
/** 敵弾定義の namespace 付き ID。 */
export type BulletId = `bullet.${string}`;
/** プレイヤーショット定義の namespace 付き ID。 */
export type PlayerShotId = `playerShot.${string}`;
/** pattern 定義の namespace 付き ID。 */
export type PatternId = `pattern.${string}`;
/** path 定義の namespace 付き ID。 */
export type PathId = `path.${string}`;
/** pickup 定義の namespace 付き ID（pickup feature）。 */
export type PickupId = `pickup.${string}`;
export type BombId = `bomb.${string}`;
export type AffinityRulesId = `affinity.${string}`;
export type RankRuleId = `rank.${string}`;

/**
 * runtime adapter が解決できる asset key の一覧。
 *
 * Core は画像や音声をロードしないが、content が存在しない asset を参照していないかは検証する。
 */
export type AssetKeyRegistry = {
  keys: readonly string[];
};

/**
 * 自機性能の最小 content 定義。
 *
 * Bomb / Graze は optional feature 側へ隔離し、basic core では移動・当たり判定・
 * ライフ・通常ショットだけを必須にする。
 */
export type PlayerDefinition = {
  id: PlayerId;
  version: number;
  asset: string;
  movement: {
    speed: number;
    focusSpeed: number;
  };
  collision: {
    radius: number;
  };
  /** bomb を有効にしたときは全自機に指定する。装備しない自機は null。 */
  bomb?: { definition: BombId | null };
  /** affinity を有効にしたときの初期属性と切替順。 */
  initialAffinity?: string;
  availableAffinities?: readonly [string, string];
  /** graze feature を有効にしたときだけ、すべての自機に指定する。 */
  graze?: {
    /** 被弾の半径 `collision.radius` より大きいグレイズの半径（px）。 */
    radius: number;
    /** 同じ敵弾に対するグレイズを 1 回に限るか。 */
    oncePerBullet: boolean;
  };
  life: {
    initialLives: number;
    invincibleTicksAfterHit: number;
  };
  shot: {
    definition: PlayerShotId;
  };
};

/** ステージの難易度と出現予定。ボスも通常の敵と同じ timeline 上で出現する。 */
export type StageDefinition = {
  id: StageId;
  version: number;
  difficulties: readonly Difficulty[];
  timeline: readonly StageTimelineStep[];
  /** boss feature。未指定の面は通常の全滅・退場条件で終了する。 */
  boss?: BossDefinition;
};

/** 面の timeline で 1 回だけ出る敵をボスとして選ぶ。警告は出現の warningTicks 前（0 で無効）。 */
export type BossDefinition = {
  enemy: EnemyId;
  warningTicks: number;
  phases?: readonly BossPhaseDefinition[];
};

/** 今の形態の下限 HP。閾値以下になれば次の形態へ進み、最後の下限 0 で撃破する。 */
export type BossPhaseDefinition = { id: string; hpTo: number; pattern: PatternId };

/** 固定 tick 上で実行される stage timeline の 1 手順。 */
export type StageTimelineStep = {
  tick: number;
  action: StageTimelineAction;
};

/**
 * basic core の timeline action。
 *
 * まずは敵 spawn のみを許可し、enemy / path / pattern の参照検証を Core 側で行う。
 */
export type StageTimelineAction = {
  type: "spawnEnemy";
  enemy: EnemyId;
  path: PathId;
  pattern: PatternId;
  position: {
    x: number;
    y: number;
  };
};

/** 敵の最小 content 定義。score は basic scoreOnKill で使う固定値。 */
export type EnemyDefinition = {
  id: EnemyId;
  version: number;
  asset: string;
  collision: {
    radius: number;
  };
  hp: number;
  score: number;
  affinity?: string;
  /** 撃破したときに出す pickup。pickup feature が有効なときだけ置ける（design 20）。 */
  drops?: readonly EnemyDropDefinition[];
};

/**
 * enemy を撃破したときに出す pickup（pickup feature）。`count` 個を撃破した位置を中心に横へ `spread` px の幅で等間隔に並べる
 * （`count` が 1 か `spread` を省略すれば撃破した位置に重ねる）。
 */
export type EnemyDropDefinition = {
  pickup: PickupId;
  count: number;
  spread?: number;
};

/** 撃破した enemy が落とす回収 item の content 定義（pickup feature、design 9.9）。 */
export type PickupDefinition = {
  id: PickupId;
  version: number;
  asset: string;
  /** 回収したときに足す score。 */
  score: number;
  /** 自機の中心とこの距離以内に入った pickup を回収する（px）。 */
  collectRadius: number;
  /** 自機の中心とこの距離以内に入った pickup を自機へ吸い寄せる（px）。省略すると吸い寄せない。 */
  magnetRadius?: number;
  /** 出てからの速度（px / tick）。 */
  velocity: {
    x: number;
    y: number;
  };
};

/** 敵弾の最小 content 定義。弾速や弾幕は pattern 側で拡張する。 */
export type BulletDefinition = {
  id: BulletId;
  version: number;
  asset: string;
  affinity?: string;
  /** bomb が有効なときだけ参照し、未指定なら true とする。 */
  clearOnBomb?: boolean;
  collision: {
    radius: number;
  };
};

/** プレイヤーショットの最小 content 定義。 */
export type PlayerShotDefinition = {
  id: PlayerShotId;
  version: number;
  asset: string;
  collision: {
    radius: number;
  };
  damage: number;
  fire: {
    intervalTicks: number;
  };
  projectile: {
    velocity: {
      x: number;
      y: number;
    };
    lifetimeTicks: number;
  };
};

/**
 * 敵 pattern の content 定義。
 *
 * `fireOnSpawn` は spawn 直後に 1 batch だけ敵弾を生成する最小形、`steps` は `wait` / `fire` / `loop` / `repeat` / `if` の命令列
 * （PatternProgram）で、1 つの pattern ではどちらか一方だけを使う。`parallel`、`set`、`move`、`randomSpread` などは後続の DSL で扱う。
 */
export type PatternDefinition = {
  id: PatternId;
  version: number;
  /** spawn tick から実行する命令列。`fireOnSpawn` とは同時に指定できない。 */
  steps?: readonly PatternStepDefinition[];
  fireOnSpawn?: {
    bullet: BulletId;
    offset: {
      x: number;
      y: number;
    };
    /** 敵弾の速度（px / tick）。省略した敵弾は動かない。 */
    velocity?: {
      x: number;
      y: number;
    };
  };
};

/** pattern の 1 命令。1 step は `wait`、`fire`、`loop`、`repeat`、`if` のどれか 1 つの key だけを持つ。 */
export type PatternStepDefinition =
  | PatternRepeatStepDefinition
  | {
    /**
     * 同じ tick のうちに戻る top-level の step index。戻った先から loop までの間に `wait` を含む必要がある。`repeat` の `steps` と `if`
     * の `then` / `else` の中には置けない。
     */
    loop: number;
  };

/** `repeat` と `if` の `steps` に置ける命令（`loop` 以外）。 */
export type PatternRepeatStepDefinition =
  | {
    /** 次の命令を実行するまで待つ tick 数。 */
    wait: number;
  }
  | {
    fire: PatternFireDefinition;
  }
  | {
    repeat: PatternRepeatDefinition;
  }
  | {
    if: PatternIfDefinition;
  };

/**
 * stage の difficulty で命令を選ぶ分岐。stage を始めるとき（restore では snapshot の difficulty で）に解決して PatternProgram に
 * 展開するため、runner の状態は増えない。
 */
export type PatternIfDefinition = {
  /** `then` を使う difficulty。重複なく 1 つ以上。 */
  difficulty: readonly Difficulty[];
  then: readonly PatternRepeatStepDefinition[];
  /** difficulty が `difficulty` に含まれないときの命令。省略すると何もしない。 */
  else?: readonly PatternRepeatStepDefinition[];
};

/**
 * `steps` を `count` 回続けて実行する命令。load 時に展開して PatternProgram の run に正規化するため、runner の状態は増えない。
 */
export type PatternRepeatDefinition = {
  count: number;
  steps: readonly PatternRepeatStepDefinition[];
};

/**
 * pattern の発射命令。
 *
 * 向きは自機を狙う `aim: player` か、+x を 0°、+y（下）へ回る向きを正とする `angleDeg` のどちらか一方で指定し、0.25° 刻みの角度
 * step にそろえる。`fan` は基準の向きを中心に `count` 発を、最初と最後の弾の間が `spreadDeg` になるよう等間隔に並べ、`radial` は
 * 基準の向きから 1 周を `count` 等分した向きに並べる（`fan` と `radial` はどちらか一方）。`stream` は各向きに、`speed` から
 * `speedStep` ずつ変えた速さの弾を `count` 発重ねる。
 */
export type PatternFireDefinition = {
  bullet: BulletId;
  /** 発射元。現在は発射する enemy の位置だけを扱う。 */
  origin?: "self";
  /** 敵弾の速さ（px / tick）。`stream` では最初の弾の速さ。 */
  speed: number;
  stream?: {
    count: number;
    /** 次の弾へ足す速さ（px / tick）。負なら遅くなる。`count` が 2 以上なら 0 以外で、すべての弾の速さが正で上限以下になる必要がある。 */
    speedStep: number;
  };
} & (
  | {
    fan?: {
      count: number;
      spreadDeg: number;
    };
    radial?: never;
  }
  | {
    radial: {
      /** 1 周を等分する弾数。360° を `count` で割った角度が 0.25° の倍数になる数だけを受け付ける。 */
      count: number;
    };
    fan?: never;
  }
) & (
  | {
    aim: "player";
    angleDeg?: never;
  }
  | {
    angleDeg: number;
    aim?: never;
  }
);

/**
 * enemy の移動 path。
 *
 * `segments` を先頭から順に実行し、各 segment は `duration` tick の間 `velocity` で等速移動する。segment 内の位置は
 * segment 開始位置 `p0` と経過 tick `t` から `p0 + velocity * t` として求め、`offset` を持つ segment はその sine の変位を足す。
 * `segments` を省略するか空にした path は動かない。
 */
export type PathDefinition = {
  id: PathId;
  version: number;
  segments?: readonly PathSegmentDefinition[];
};

/** path の 1 区間。 */
export type PathSegmentDefinition = {
  type: "velocity";
  duration: number;
  velocity: {
    x: number;
    y: number;
  };
  offset?: PathSineOffsetDefinition;
};

/**
 * segment の基本位置に足す sine の相対変位（design 9.8）。速度は変えない。
 *
 * segment 内経過 tick `t` の変位は `amplitude * sin(floor(t * 1440 / periodTicks) step)` で、sine は決定的な表から引く。
 */
export type PathSineOffsetDefinition = {
  type: "sine";
  axis: "x" | "y";
  amplitude: number;
  periodTicks: number;
};

/**
 * 1 title / 1 content pack が Core へ渡す registry。
 *
 * 配列順は deterministic な処理順へ影響しうるため、load 時に validated snapshot として固定する。
 */
export type ContentRegistry = {
  /**
   * title / content pack をまたいで一意な immutable release identity。
   * 単なるローカル連番は使わず、同じ値を異なる content payload に再利用しない。
   */
  version: string;
  assetKeys: AssetKeyRegistry;
  players: readonly PlayerDefinition[];
  stages: readonly StageDefinition[];
  enemies: readonly EnemyDefinition[];
  bullets: readonly BulletDefinition[];
  playerShots: readonly PlayerShotDefinition[];
  patterns: readonly PatternDefinition[];
  paths: readonly PathDefinition[];
  /**
   * optional feature が持つ content（design 20）。有効な feature の collection は必須で（content のない feature は空の配列）、その
   * feature の module が検証する。有効でない feature の collection は検証せずに読み込むだけで Core は読まず、load は warning を返す。
   */
  features?: FeatureContentRegistry;
};

/** 所持数、消費数と発動効果をまとめたボムの定義（design 9.4）。 */
export type BombDefinition = {
  id: BombId;
  version: number;
  asset: string;
  cost: number;
  inventory: { initialBombs: number; maxBombs: number; refill: { type: "none" } };
  invincibleTicks: number;
  effects: readonly BombEffect[];
};

export type BombEffect =
  | { type: "clearBullets"; target: "enemyBullet"; radius: "fullScreen"; scorePerBullet: number }
  | { type: "damageEnemies"; damage: number; radius: "fullScreen" }
  | { type: "emitEvent"; event: "bombUsed" };

/** 2 種の属性に対する衝突結果と切替待ち時間（design 9.11）。 */
export type AffinityRules = {
  id: AffinityRulesId;
  version: number;
  values: readonly [string, string];
  rules: {
    same: { playerBulletVsEnemy: "normal"; enemyBulletVsPlayer: "absorb" };
    opposite: { playerBulletVsEnemy: "damage_bonus"; enemyBulletVsPlayer: "damage" };
    switch: { cooldownTicks: number; keepsShotBuffer: true };
  };
};

/** rank の初期値、変化量と弾幕に反映する項目（design 9.10）。 */
export type RankRule = {
  id: RankRuleId;
  version: number;
  enabled: true;
  initial: number;
  min: number;
  max: number;
  modifiers: { scoreGain: number; playerDeath: number; bombUse?: number };
  appliesTo: { enemyHp: false; bulletSpeed: boolean; fireInterval: boolean };
};

/** optional feature ごとの content の collection。 */
export type FeatureContentRegistry = {
  bombs?: readonly BombDefinition[];
  affinities?: readonly AffinityRules[];
  rankRules?: readonly RankRule[];
  pickups?: readonly PickupDefinition[];
};

/**
 * Core にロードする game definition の最上位構造。
 *
 * `schemaVersion` と `content.version` は replay 互換性の判断材料になる。
 */
export type GameDefinition = {
  schemaVersion: string;
  enabledFeatures: readonly EnabledFeature[];
  defaultPlayerId: PlayerId;
  defaultAffinityRulesId?: AffinityRulesId;
  defaultRankRuleId?: RankRuleId;
  content: ContentRegistry;
};
