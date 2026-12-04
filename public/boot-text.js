// The loading screen's words in the interface's language, from the last launch, before
// anything is drawn. Runs right after the screen is in the page.
(function () {
  try {
    var boot = JSON.parse(localStorage.getItem("shelduck.boot.v1") || "null");
    if (!boot || typeof boot.starting !== "string" || boot.starting.length > 60) return;
    var splash = document.getElementById("splash");
    var step = splash && splash.querySelector(".splash__step");
    if (step) step.textContent = boot.starting;
    if (splash && typeof boot.startingApp === "string" && boot.startingApp.length <= 60) splash.setAttribute("aria-label", boot.startingApp);
    if (boot.language === "fr" || boot.language === "en") document.documentElement.lang = boot.language;
  } catch (error) {
    // No storage: the English words stay.
  }
})();
