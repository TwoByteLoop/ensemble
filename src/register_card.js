/*
 * The browser needs one custom HTML element named ensemble-card. The build puts all the feature
 * classes in scope first. Here we give their methods to that one element. When a method in one
 * file calls this.paint(), the browser finds the method contributed by navigation.js.
 */
/** Compose independent card features once before defining the custom element.
 * Methods run on the same element. Reject duplicates instead of silently overriding behavior.
 */
class EnsembleCard extends Transport {}
for (const feature of [
  State,
  Scenes,
  Navigation,
  Entertainment,
  SystemPlayback,
  Weather,
  WeatherLocation,
  Sensors,
  Charts,
  Household,
  Diagnostics,
  Inventory,
  ActivityDetails,
  Adaptive,
  Rehearsal,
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
  // A prototype is where a class keeps its shared methods. Descriptors let us copy those methods
  // without accidentally running a getter.
  const descriptors = Object.getOwnPropertyDescriptors(feature.prototype);
  // Transport already sets up each new instance. A feature must never replace that setup.
  delete descriptors.constructor;
  for (const name of Object.keys(descriptors)) {
    if (Object.hasOwn(EnsembleCard.prototype, name) || Object.hasOwn(Transport.prototype, name)) {
      throw new Error("Duplicate card method " + name);
    }
  }
  Object.defineProperties(EnsembleCard.prototype, descriptors);
}
// Only now can the browser create a complete working card from an HTML tag.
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
      // Forward each update to the same child card. Replacing it would forget the open page and
      // any gesture in progress.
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
