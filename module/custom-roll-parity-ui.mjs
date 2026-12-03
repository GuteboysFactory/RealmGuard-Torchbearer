import { legacyMixedPolishEnabled } from "./legacy-mixed-scope.mjs";
import { installCustomRollParityAction as baselineInstall } from "./baseline-1.13.1/custom-roll-parity-ui.mjs";
import { beginRollChat, claimActorRoll, releaseActorRoll, spendRollResource } from "./roll-chat.mjs";
import { baselineObstacle } from "./obstacles.mjs";
import { compactRollCard, rollCardDiceHistory, rollCardOutcome } from "./roll-card.mjs";
import { observeCustomRollParity } from "./test-parity-service.mjs";

async function customRollWithParity() {
  const fate = Number(this.actor.system.resources?.fate?.value ?? 0);
  const persona = Number(this.actor.system.resources?.persona?.value ?? 0);
  const nature = this.actor._natureState().current;
  const tapAvailable = persona > 0 && nature > 0;
  const tapControls = `<fieldset><legend>Tap Nature</legend><label><input type="checkbox" name="tapNature" ${tapAvailable ? "" : "disabled"}> Add current Nature (+${nature}D, costs 1 Persona)</label><label>Nature scope <select name="natureScope" ${tapAvailable ? "" : "disabled"}><option value="within">Within Nature descriptors</option><option value="against">Against Nature descriptors</option></select></label>${tapAvailable ? "" : "<p>Requires current Nature and 1 Persona.</p>"}</fieldset>`;
  const result = await foundry.applications.api.DialogV2.wait({
    window: { title: "Realm Guard · Custom Roll · Free Dice Pool", resizable: true }, modal: false, rejectClose: false,
    content: `<div class="rg-free-custom-roll"><div class="rg-brand">REALM GUARD / TORCHBEARER</div><h2>Custom Roll · Free Dice Pool</h2><p>Custom Roll is intentionally freeform. Use the normal Skill or Ability buttons on the sheet whenever standard rules automation and Learning should apply.</p><label>Label<input name="label" value="Improvised Test" maxlength="80"></label><div class="rg-roll-dialog-grid"><label>Base Dice<input type="number" name="dice" min="0" max="30" value="3"></label><label>Obstacle<input type="number" name="obstacle" min="0" max="20" value="${baselineObstacle()}"></label><label>Extra Dice<input type="number" name="extra" min="0" max="20" value="0"></label><label>Persona dice<select name="persona">${[0,1,2,3].filter(n=>n<=persona).map(n=>`<option value="${n}">${n} Persona · +${n}D</option>`).join("")}</select></label></div>${tapControls}<p class="rg-custom-roll-warning"><i class="fa-solid fa-circle-info"></i> Free Dice Pool does not infer Conditions, Help or Learning/Advancement. Set the pool and Obstacle manually for improvised or table-adjudicated tests.</p></div>`,
    buttons: [
      { action: "roll", label: "Roll", icon: "fa-solid fa-dice", default: true, callback: (_e,b) => ({ label: b.form?.elements?.label?.value || "Improvised Test", dice: Math.max(0, Number(b.form?.elements?.dice?.value||0)), obstacle: Math.max(0, Number(b.form?.elements?.obstacle?.value||0)), extra: Math.max(0, Number(b.form?.elements?.extra?.value||0)), persona: Math.max(0, Math.min(3, Number(b.form?.elements?.persona?.value||0))), tapNature: Boolean(tapAvailable && b.form?.elements?.tapNature?.checked), natureScope: b.form?.elements?.natureScope?.value || "within" }) },
      { action: "cancel", label: "Cancel", callback: () => null }
    ]
  });
  if (!result) return;
  const personaCost = result.persona + Number(Boolean(result.tapNature));
  const natureDice = result.tapNature ? this.actor._natureState().current : 0;
  if (result.tapNature && !natureDice) return ui.notifications.warn("Realm Guard: No current Nature.");
  if (personaCost > Number(this.actor.system.resources?.persona?.value ?? 0)) return ui.notifications.warn("Realm Guard: Not enough Persona.");
  const pool = Math.max(0, result.dice + result.extra + result.persona + natureDice);
  if (!pool) return ui.notifications.warn("Realm Guard: Custom Roll dice pool is 0.");
  if (!claimActorRoll(this.actor)) return ui.notifications.warn("Realm Guard: Finish the pending chat choices for this character first.");
  let rollChat = null;
  try {
  const roll = await new Roll(`${pool}d6`).evaluate();
  const faces = roll.dice.flatMap(d => d.results.map(r => r.result));
    await spendRollResource(this.actor, "persona", personaCost, { reason: `Custom Roll · ${result.label}` });
    rollChat = await beginRollChat(this.actor, result.label, faces);
  let bonusFaces = [];
  const sixes = faces.filter(v=>v===6).length;
  let spendFate = false;
  if (sixes && fate > 0) {
    spendFate = await this.actor._askFateAfterSixes({ chatDecision: rollChat, roleName: result.label, sixCount: sixes });
    if (spendFate) { bonusFaces = await this.actor._explodeSixes(faces); await spendRollResource(this.actor, "fate", 1, { reason: `Custom Roll · ${result.label}` }); }
  }
  const all = faces.concat(bonusFaces);
  if (bonusFaces.length) await rollChat.animate("Fate dice", bonusFaces);
  const successes = all.filter(v=>v>=4).length;
  const passed = successes >= result.obstacle;
  const tax = this.actor._natureTax({ passed, margin: Math.abs(successes - result.obstacle) }, { tapped: result.tapNature, scope: result.natureScope });
  const taxed = tax ? await this.actor._applyNatureTax(tax, "Tap Nature · Custom Roll") : null;
  observeCustomRollParity(this.actor, {
    label: result.label,
    baseDice: result.dice,
    extraDice: result.extra,
    personaDice: result.persona,
    pool,
    target: result.obstacle,
    faces,
    supplementalFaces: bonusFaces,
    successes,
    outcome: passed ? "PASS" : "FAIL",
    margin: Math.abs(successes - result.obstacle),
    fateSpent: spendFate
  });
  await rollChat.finish(choices => compactRollCard({
    title: result.label, kind: "Custom Roll", pool, classes: "rg-custom-roll-chat",
    entries: [["Base", `${result.dice}D`], result.extra && ["Extra Dice", `+${result.extra}D`], result.persona && ["Persona", `−${result.persona} · +${result.persona}D`], natureDice && ["Tap Nature", `−1 Persona · +${natureDice}D`]],
    support: choices + "<p>Free dice pool. Learning is not recorded.</p>"
      + (taxed ? `<p class="rg-nature-tax"><b>Nature Tax:</b> −${taxed.tax} → ${taxed.current}/${taxed.maximum}</p>` : ""),
    history: rollCardDiceHistory(faces, {}, {}, bonusFaces),
    faces: all, outcome: rollCardOutcome(successes, result.obstacle)
  }));
    } catch (error) { await rollChat?.interrupt(); throw error; } finally { releaseActorRoll(this.actor); }

}

Object.defineProperty(customRollWithParity, "_rgM3CustomRollParity", { value: true });

export function installCustomRollParityAction(ActorSheetClass) {
  const actions = ActorSheetClass?.DEFAULT_OPTIONS?.actions;
  if (!actions || typeof actions.customRoll !== "function") return false;
  if (actions.customRoll._rgM3CustomRollParity) return true;
  const BaselineSheet = { DEFAULT_OPTIONS: { actions: { customRoll: function () {} } } };
  baselineInstall(BaselineSheet);
  actions.customRoll = function (...args) {
    return (legacyMixedPolishEnabled() ? customRollWithParity : BaselineSheet.DEFAULT_OPTIONS.actions.customRoll).apply(this, args);
  };
  Object.defineProperty(actions.customRoll, "_rgM3CustomRollParity", { value: true });
  return true;
}
