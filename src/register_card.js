/** Compose independent card features once before defining the custom element.
 * Methods run on the same element. Reject duplicates instead of silently overriding behavior.
 */
class EnsembleCard extends Transport {}
for (const feature of [
  State,
  Scenes,
  Navigation,
  Entertainment,
  Weather,
  Sensors,
  Charts,
  Household,
  Diagnostics,
  Inventory,
  Adaptive,
  Studio,
  Profiles,
  Controls,
  Sheets,
  Actions,
  Preferences,
  LightGestures,
  Inspector,
  Gestures,
]) {
  const descriptors = Object.getOwnPropertyDescriptors(feature.prototype);
  delete descriptors.constructor;
  for (const name of Object.keys(descriptors)) {
    if (Object.hasOwn(EnsembleCard.prototype, name) || Object.hasOwn(Transport.prototype, name)) {
      throw new Error("Duplicate card method " + name);
    }
  }
  Object.defineProperties(EnsembleCard.prototype, descriptors);
}
customElements.define("ensemble-card", EnsembleCard);
window.customCards = window.customCards || [];
window.customCards.push({
  type: "ensemble-card",
  name: "Ensemble",
  description: "Your rooms, entertainment and household status",
  preview: false,
});

// Fresh installations can open the same card directly from the HA sidebar.
if (!customElements.get("ensemble-home")) {
  customElements.define(
    "ensemble-home",
    class extends HTMLElement {
      set hass(value) {
        if (!this.card) {
          this.card = document.createElement("ensemble-card");
          this.card.setConfig({ type: "custom:ensemble-card" });
          this.appendChild(this.card);
        }
        this.card.hass = value;
      }
    },
  );
}
