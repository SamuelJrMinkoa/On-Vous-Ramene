import assert from "node:assert/strict";
import test from "node:test";
import { renderAuthEmail, resolveRedirect, resolveSpace, SUPPORTED_AUTH_ACTIONS } from "./templates.js";

const actions = SUPPORTED_AUTH_ACTIONS;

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

test("the 13 authentication operations have distinct myOVR and OVR Club copy", () => {
  assert.equal(actions.length, 13);
  const professionalSubjects = new Set();
  const customerSubjects = new Set();
  for (const action of actions) {
    const customer = renderAuthEmail({ space: "customer", action, firstName: "Élodie", email: "elodie@example.fr", confirmationUrl: "https://example.test/secure", token: "123456" });
    const professional = renderAuthEmail({ space: "professional", action, firstName: "Élodie", email: "elodie@example.fr", confirmationUrl: "https://example.test/secure", token: "123456", professional: { businessName: "Cabinet Démo", siret: "12345678901234", representative: "Élodie Martin" } });
    assert.notEqual(customer.subject, professional.subject, action);
    professionalSubjects.add(professional.subject);
    customerSubjects.add(customer.subject);
    assert.match(professional.html, /Informations relatives à votre compte professionnel/);
    assert.match(professional.html, /Cabinet Démo/);
    assert.match(professional.html, /12345678901234/);
    assert.match(professional.html, /Élodie Martin/);
    assert.match(professional.html, /elodie@example\.fr/);
    assert.match(professional.html, /<td[^>]*>Opération<\/td>/);
    assert.match(professional.html, /ovrclub_logo_entreprise-dark\.png/);
    assert.match(professional.text, /L’équipe OVR Club – On Vous Ramène/);
    assert.match(customer.html, /myovr_logo_grandpublic\.png/);
    assert.match(customer.text, /L’équipe myOVR/);
  }
  assert.equal(professionalSubjects.size, 13);
  assert.equal(customerSubjects.size, 13);
});

test("professional emails do not invent missing company information", () => {
  const email = renderAuthEmail({ space: "professional", action: "signup", email: "inscription@example.fr" });
  assert.equal((email.html.match(/Non renseigné/g) || []).length, 3);
  assert.match(email.html, /inscription@example\.fr/);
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

test("redirects stay within the account's own domain and portal", () => {
  assert.equal(resolveRedirect("professional", "signup", "https://onvousramene.com/espace-professionnel.html?email-confirmed=1"), "https://onvousramene.com/espace-professionnel.html?email-confirmed=1");
  assert.equal(resolveRedirect("customer", "recovery", "https://onvousramene.com/reinitialiser-mot-de-passe.html?space=customer"), "https://onvousramene.com/reinitialiser-mot-de-passe.html?space=customer");
  assert.equal(resolveRedirect("professional", "signup", "https://evil.example/steal"), "https://onvousramene.com/espace-professionnel.html");
  assert.equal(resolveRedirect("admin", "invite", "https://onvousramene.com/espace-personnel.html"), "https://admin.onvousramene.com/");
});
