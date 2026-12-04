document.documentElement.classList.replace("no-js", "js");

const reducedMotion = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
const finePointer = window.matchMedia("(pointer: fine)").matches;
const menuToggle = document.querySelector(".menu-toggle");
const mainNav = document.querySelector(".main-nav");

// Keep the shared navigation aligned with the page that is open.
const currentPage = window.location.pathname.split("/").pop() || "index.html";
document.querySelectorAll(".main-nav a").forEach(function (link) {
  if (link.getAttribute("href") === currentPage) link.setAttribute("aria-current", "page");
});

function closeMenu() {
  if (!menuToggle || !mainNav) return;
  menuToggle.setAttribute("aria-expanded", "false");
  menuToggle.setAttribute("aria-label", "Ouvrir le menu");
  mainNav.classList.remove("is-open");
}

if (menuToggle && mainNav) {
  menuToggle.addEventListener("click", function () {
    const open = menuToggle.getAttribute("aria-expanded") !== "true";
    menuToggle.setAttribute("aria-expanded", String(open));
    menuToggle.setAttribute("aria-label", open ? "Fermer le menu" : "Ouvrir le menu");
    mainNav.classList.toggle("is-open", open);
  });
  mainNav.querySelectorAll("a").forEach(function (link) { link.addEventListener("click", closeMenu); });
  document.addEventListener("keydown", function (event) { if (event.key === "Escape") closeMenu(); });
  document.addEventListener("click", function (event) {
    if (!mainNav.contains(event.target) && !menuToggle.contains(event.target)) closeMenu();
  });
  window.addEventListener("resize", function () { if (window.innerWidth > 920) closeMenu(); });
}

// Reveal cards as they enter view, with a visible fallback for reduced motion or older browsers.
const revealItems = document.querySelectorAll(".reveal");
if (!reducedMotion && "IntersectionObserver" in window) {
  const revealObserver = new IntersectionObserver(function (entries, observer) {
    entries.forEach(function (entry) {
      if (entry.isIntersecting) {
        entry.target.classList.add("is-visible");
        observer.unobserve(entry.target);
      }
    });
  }, { threshold: 0.1, rootMargin: "0px 0px -24px 0px" });
  revealItems.forEach(function (item) { revealObserver.observe(item); });
} else {
  revealItems.forEach(function (item) { item.classList.add("is-visible"); });
}

// Gentle pointer light, tilt and Quokka reactions on devices with a precise pointer.
const mascot = document.querySelector(".home-mascot");
if (mascot && !reducedMotion) {
  let blinkTimer;
  let idleTimer;
  let curiousTimer;
  function showCuriosity() {
    if (document.hidden || mascot.classList.contains("is-curious")) return;
    mascot.classList.add("is-curious");
    window.clearTimeout(curiousTimer);
    curiousTimer = window.setTimeout(function () { mascot.classList.remove("is-curious"); }, 1700);
  }
  function scheduleBlink() {
    window.clearTimeout(blinkTimer);
    blinkTimer = window.setTimeout(function () {
      if (!document.hidden) {
        mascot.classList.add("is-blinking");
        window.setTimeout(function () { mascot.classList.remove("is-blinking"); }, 190);
      }
      scheduleBlink();
    }, 3600 + Math.random() * 3200);
  }
  function scheduleIdleReaction() {
    window.clearTimeout(idleTimer);
    idleTimer = window.setTimeout(function () {
      if (!document.hidden && Math.random() < .35) showCuriosity();
      scheduleIdleReaction();
    }, 28000 + Math.random() * 20000);
  }
  scheduleBlink();
  scheduleIdleReaction();
  mascot.addEventListener("pointerenter", function (event) {
    if (event.pointerType === "mouse" && Math.random() < .35) showCuriosity();
  }, { passive: true });
  document.addEventListener("visibilitychange", function () {
    if (!document.hidden) { scheduleBlink(); scheduleIdleReaction(); }
  });
}

if (finePointer && !reducedMotion) {
  let frame = 0;
  let pointer = null;
  const gaze = mascot && mascot.querySelectorAll(".mascot-gaze");
  function updatePointer() {
    frame = 0;
    if (!pointer) return;
    document.documentElement.style.setProperty("--pointer-x", pointer.x + "px");
    document.documentElement.style.setProperty("--pointer-y", pointer.y + "px");
    document.body.classList.add("has-pointer");
    if (mascot) {
      const rect = mascot.getBoundingClientRect();
      if (rect.bottom > 0 && rect.top < window.innerHeight) {
        const dx = pointer.x - (rect.left + rect.width / 2);
        const dy = pointer.y - (rect.top + rect.height / 2);
        const proximity = Math.hypot(dx / rect.width, dy / rect.height);
        if (proximity < 1.12) {
          const x = Math.max(-1, Math.min(1, dx / (rect.width * .72)));
          const y = Math.max(-1, Math.min(1, dy / (rect.height * .72)));
          mascot.classList.add("is-near");
          mascot.style.setProperty("--parallax-x", (x * 4).toFixed(1) + "px");
          mascot.style.setProperty("--parallax-y", (y * 3).toFixed(1) + "px");
          mascot.style.setProperty("--mascot-tilt", (x * .8).toFixed(2) + "deg");
          mascot.style.setProperty("--mascot-react", "1.012");
          if (gaze) gaze.forEach(function (eye) {
            eye.style.setProperty("--gaze-x", (x * 7).toFixed(1) + "px");
            eye.style.setProperty("--gaze-y", (y * 6).toFixed(1) + "px");
          });
        } else {
          resetMascot();
        }
      } else {
        resetMascot();
      }
    }
  }
  function resetMascot() {
    if (!mascot) return;
    mascot.classList.remove("is-near");
    mascot.style.setProperty("--parallax-x", "0px");
    mascot.style.setProperty("--parallax-y", "0px");
    mascot.style.setProperty("--mascot-tilt", "0deg");
    mascot.style.setProperty("--mascot-react", "1");
    if (gaze) gaze.forEach(function (eye) {
      eye.style.setProperty("--gaze-x", "0px");
      eye.style.setProperty("--gaze-y", "0px");
    });
  }
  document.addEventListener("pointermove", function (event) {
    if (event.pointerType === "touch") return;
    pointer = { x: event.clientX, y: event.clientY };
    if (!frame) frame = window.requestAnimationFrame(updatePointer);
  }, { passive: true });
  document.addEventListener("pointerout", function (event) {
    if (event.relatedTarget) return;
    pointer = null;
    if (frame) window.cancelAnimationFrame(frame);
    frame = 0;
    resetMascot();
  }, { passive: true });
  document.querySelectorAll("[data-tilt]").forEach(function (card) {
    card.addEventListener("pointermove", function (event) {
      if (event.pointerType === "touch") return;
      const rect = card.getBoundingClientRect();
      const x = (event.clientX - rect.left) / rect.width;
      const y = (event.clientY - rect.top) / rect.height;
      card.style.setProperty("--tilt-y", ((x - 0.5) * 4).toFixed(2) + "deg");
      card.style.setProperty("--tilt-x", ((0.5 - y) * 3).toFixed(2) + "deg");
    });
    card.addEventListener("pointerleave", function () {
      card.style.setProperty("--tilt-x", "0deg");
      card.style.setProperty("--tilt-y", "0deg");
    });
  });
}

const year = document.getElementById("year");
if (year) year.textContent = new Date().getFullYear();

// Prepare the hosted thank-you redirect and validate the optional CV before upload.
const driverApplication = document.getElementById("driver-application");
if (driverApplication) {
  const nextUrl = driverApplication.querySelector("input[name='_next']");
  if (nextUrl) nextUrl.value = new URL("candidature-envoyee.html", window.location.href).href;
  const formUrl = driverApplication.querySelector("input[name='_url']");
  if (formUrl) formUrl.value = window.location.href;
  driverApplication.addEventListener("submit", function (event) {
    const status = document.getElementById("application-status");
    const fileInput = driverApplication.querySelector("input[type='file']");
    const file = fileInput && fileInput.files && fileInput.files[0];
    const allowed = /\.(pdf|doc|docx|odt)$/i;
    if (file && !allowed.test(file.name)) {
      event.preventDefault();
      if (status) status.textContent = "Choisissez un CV au format PDF, DOC, DOCX ou ODT.";
      return;
    }
    if (file && file.size > 10 * 1024 * 1024) {
      event.preventDefault();
      if (status) status.textContent = "Le CV dépasse la limite de 10 Mo. Réduisez sa taille puis réessayez.";
      return;
    }
    if (status) status.textContent = "Envoi de votre candidature en cours…";
  });
}

// The professional contact form opens a prepared message; it never submits a booking.
const form = document.getElementById("pro-contact");
if (form) {
  form.addEventListener("submit", function (event) {
    event.preventDefault();
    if (!form.reportValidity()) return;
    const data = new FormData(form);
    const fields = [["Nom", "name"], ["Entreprise", "company"], ["E-mail", "email"], ["Téléphone", "phone"], ["Projet", "message"]];
    const body = fields.map(function (field) {
      return field[0] + " : " + (data.get(field[1]) || "Non renseigné");
    }).join("\n");
    const subject = encodeURIComponent("Contact professionnel — site OVR");
    const status = document.getElementById("form-status");
    if (status) status.textContent = "Votre messagerie va s’ouvrir avec votre demande préremplie. Vérifiez-la avant l’envoi.";
    window.location.href = "mailto:contact@onvousramene.fr?subject=" + subject + "&body=" + encodeURIComponent(body);
  });
}
