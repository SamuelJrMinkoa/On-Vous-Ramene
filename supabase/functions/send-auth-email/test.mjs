import assert from "node:assert/strict";
import test from "node:test";
import { renderAuthEmail, resolveRedirect, resolveSpace } from "./templates.js";

const actions = [
  "signup", "invite", "recovery", "magiclink", "email_change", "reauthentication",
  "password_changed_notification", "email_changed_notification", "phone_changed_notification",
  "identity_linked_notification", "identity_unlinked_notification",
  "mfa_factor_enrolled_notification", "mfa_factor_unenrolled_notification",
];

test("renders each supported authentication email in French for the three OVR spaces", () => {
  for (const space of ["customer", "professional", "admin"]) {
    for (const action of actions) {
      const email = renderAuthEmail({ space, action, firstName: "Élodie <script>", email: "elodie@example.fr", confirmationUrl: "https://example.test/confirm?a=1&b=2", token: "123456", newEmail: "nouveau@example.fr" });
      assert.match(email.subject, space === "customer" ? /^myOVR —/ : space === "professional" ? /^OVR Club —/ : /^OVR Admin —/);
      assert.match(email.html, /lang="fr"/);
      assert.match(email.html, /Élodie &lt;script&gt;/);
      assert.doesNotMatch(email.html, /<script>/);
      assert.match(email.html, /onvousramene\.com\/assets\//);
      assert.match(email.text, /L’équipe/);
    }
  }
});

test("admin appearance can only come from the trusted database role", () => {
  assert.equal(resolveSpace({ account_type: "admin" }, ""), null);
  assert.equal(resolveSpace({ account_type: "customer" }, "admin"), "admin");
  assert.equal(resolveSpace({ account_type: "professional" }, "professional"), "professional");
  assert.equal(resolveSpace({}, "customer"), "customer");
});

test("the selected public portal controls email branding without granting privileges", () => {
  assert.equal(resolveSpace({ account_type: "customer" }, "", "https://onvousramene.com/mot-de-passe-oublie-professionnel.html"), "professional");
  assert.equal(resolveSpace({ account_type: "professional" }, "", "https://onvousramene.com/mot-de-passe-oublie.html"), "customer");
  assert.equal(resolveSpace({ account_type: "admin" }, "", "https://admin.onvousramene.com/"), null);
  assert.equal(resolveSpace({ account_type: "customer" }, "", "https://evil.example/espace-professionnel.html"), "customer");
});

test("account-deletion magic links send a verification code without a login link", () => {
  const email = renderAuthEmail({
    space: "customer",
    action: "magiclink",
    firstName: "Élodie",
    email: "elodie@example.fr",
    confirmationUrl: "https://example.test/auth/verify?token=secret",
    token: "12345678",
    verificationOnly: true,
  });
  assert.match(email.subject, /Code de vérification/);
  assert.match(email.html, /12345678/);
  assert.match(email.html, /ne vous connecte pas/);
  assert.doesNotMatch(email.html, /href="https:\/\/example\.test\/auth\/verify/);
  assert.match(email.text, /Votre code de vérification : 12345678/);
  assert.doesNotMatch(email.text, /Votre lien de connexion/);
  assert.doesNotMatch(email.text, /https:\/\/example\.test\/auth\/verify/);
});

test("confirmation, password recovery, and email-change messages are link-only", () => {
  for (const action of ["signup", "recovery", "email_change"]) {
    const email = renderAuthEmail({
      space: "professional",
      action,
      firstName: "Élodie",
      email: "elodie@example.fr",
      newEmail: "nouveau@example.fr",
      confirmationUrl: "https://example.test/auth/verify?token=secret",
      token: "87654321",
    });
    assert.match(email.html, /href="https:\/\/example\.test\/auth\/verify\?token=secret"/);
    assert.doesNotMatch(email.html, /87654321/);
    assert.doesNotMatch(email.text, /87654321/);
    assert.doesNotMatch(email.text, /Code de vérification/);
  }
});

test("reauthentication keeps its explicit verification code", () => {
  const email = renderAuthEmail({ space: "admin", action: "reauthentication", token: "12345678" });
  assert.match(email.html, /12345678/);
  assert.match(email.text, /Code de vérification : 12345678/);
});

test("redirects stay within the account's own domain and portal", () => {
  assert.equal(resolveRedirect("professional", "signup", "https://onvousramene.com/espace-professionnel.html?email-confirmed=1"), "https://onvousramene.com/espace-professionnel.html?email-confirmed=1");
  assert.equal(resolveRedirect("customer", "recovery", "https://onvousramene.com/reinitialiser-mot-de-passe.html?space=customer"), "https://onvousramene.com/reinitialiser-mot-de-passe.html?space=customer");
  assert.equal(resolveRedirect("professional", "signup", "https://evil.example/steal"), "https://onvousramene.com/espace-professionnel.html");
  assert.equal(resolveRedirect("admin", "invite", "https://onvousramene.com/espace-personnel.html"), "https://admin.onvousramene.com/");
  assert.equal(resolveRedirect("admin", "recovery", "https://onvousramene.com/reinitialiser-mot-de-passe.html?space=admin"), "https://onvousramene.com/reinitialiser-mot-de-passe.html?space=admin");
  assert.equal(resolveRedirect("admin", "recovery", "https://evil.example/reinitialiser-mot-de-passe.html?space=admin"), "https://admin.onvousramene.com/");
  assert.equal(resolveRedirect("admin", "recovery", "https://onvousramene.com/reinitialiser-mot-de-passe.html?space=customer"), "https://admin.onvousramene.com/");
});
