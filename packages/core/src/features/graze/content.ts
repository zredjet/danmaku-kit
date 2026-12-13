import type { GameDefinition } from "../../basic/content/types.ts";
import { validateAllowedKeys, validateContentItem } from "../../basic/extension/content-validation.ts";
import { errorResult, okResult } from "../../basic/result.ts";
import type { CoreError, CoreResult } from "../../basic/result.ts";
import { asRecord } from "../../basic/shared/guards.ts";

/** graze は専用の collection を持たず、選択できるすべての自機に判定の設定を必要とする（design 20）。 */
export function loadGrazeContent(definition: GameDefinition): CoreResult<null> {
  const errors: CoreError[] = [];
  definition.content.players.forEach((player, index) => {
    validateContentItem(`content.players[${index}]`, "player", player, errors, () => {
      const graze = asRecord(player.graze);
      if (!graze) {
        errors.push({ code: "definition.invalidShape", message: "player.graze must be an object when the graze feature is enabled" });
        return;
      }
      validateAllowedKeys("player.graze", graze, ["radius", "oncePerBullet"], errors);
      if (typeof graze.radius !== "number" || !Number.isFinite(graze.radius) || graze.radius <= player.collision.radius) {
        errors.push({
          code: "definition.invalidShape",
          message: "player.graze.radius must be a finite number greater than player.collision.radius",
        });
      }
      if (typeof graze.oncePerBullet !== "boolean") {
        errors.push({ code: "definition.invalidShape", message: "player.graze.oncePerBullet must be a boolean" });
      }
    });
  });
  return errors.length > 0 ? errorResult(errors) : okResult(null);
}
