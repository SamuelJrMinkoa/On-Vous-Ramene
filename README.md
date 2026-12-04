# OVR — On Vous Ramène

Site vitrine statique multipage du service OVR.

## Pages

- `index.html` — accueil et partenariat avec les Halles du Brézet
- `concept.html` — concept OVR et différence avec taxi/VTC
- `fonctionnement.html` — les trois étapes
- `zone.html` — zone autour de Clermont-Ferrand et départs particuliers
- `presse.html` — article du Connecteur
- `professionnels.html` — solutions et contact professionnel
- `espace-professionnel.html` — accès, profil, compte entreprise et demandes sécurisées
- `administration.html` — validation des comptes et suivi des demandes (rôle admin requis)
- `devenir-voiturier.html` — prise de contact pour devenir voiturier OVR
- `devenir-partenaire.html` — prise de contact autour d’un partenariat OVR
- `candidature-envoyee.html` — confirmation après l’envoi d’une candidature voiturier
- `mentions-legales.html` — mentions légales (informations d’éditeur et d’hébergeur à compléter)
- `route-simulator.js` — composant partagé d’estimation d’itinéraire sur l’accueil et la page Zone
- `assets/ovr-map-config.js` — modèle local remplacé au build par la configuration Geoapify

## Visualiser en local

Le site ne nécessite pas de compilation. Pour les pages statiques, les fichiers `styles.css`, `script.js` et le dossier `assets/` doivent rester au même niveau que les pages. Le simulateur et ses requêtes cartographiques nécessitent un site servi en HTTP/HTTPS et un jeton configuré; ouvrir le fichier HTML directement ne suffit pas.

La réservation des particuliers renvoie vers SimplyBook pour les départs proposés depuis les Halles du Brézet. Le formulaire de contact professionnel prépare un e-mail à relire avant envoi.

## Espace professionnel Supabase

Le portail professionnel est intégré à Supabase Auth et Postgres avec RLS. Voir [SUPABASE-SETUP.md](SUPABASE-SETUP.md) pour créer le projet, appliquer la migration, configurer les variables Netlify, activer Google, autoriser le premier administrateur et déployer les notifications de validation.

Le compte professionnel et ses demandes restent protégés côté base. Les entreprises en attente peuvent se connecter mais ne peuvent pas transmettre de demande. L’espace est réellement opérationnel après configuration du projet Supabase et de ses fournisseurs d’e-mail/OAuth.

Le simulateur utilise Geoapify pour les cartes, l’autocomplétion des adresses et les itinéraires, avec MapLibre GL JS pour l’affichage. Les visiteurs doivent choisir une suggestion de bâtiment/lieu précis ou une adresse avec numéro avant de calculer le trajet. Dans Netlify, définir `GEOAPIFY_API_KEY` avec une clé Geoapify configurée pour les APIs Map Tiles, Address Autocomplete et Routing, puis limiter ses domaines autorisés au domaine du site (et au sous-domaine `www` s’il est utilisé). La clé d’un navigateur est publique par nature et sera visible après le build ; elle ne doit pas être considérée comme un secret. Le build la génère dans `dist/assets/ovr-map-config.js`, qui est ignoré par Git. Surveiller les quotas du compte. Le fichier `.env` local n’est pas lu automatiquement par le build.

Pour obtenir la clé : créer un projet sur [Geoapify MyProjects](https://myprojects.geoapify.com/) et créer une clé de navigateur restreinte aux domaines autorisés. Ajouter sa valeur dans les variables d’environnement Netlify sous `GEOAPIFY_API_KEY`. Ne pas coller la clé dans les fichiers sources ni dans Git. Pour un build local, définir cette variable dans le terminal avant de lancer `node scripts/build-site.mjs`.

La page `mentions-legales.html` contient des champs à compléter. Remplacer tous les repères `[à compléter]` par les informations exactes de l’éditeur et de l’hébergeur avant publication.

Le formulaire de candidature envoie les réponses et le CV facultatif à OVR via FormSubmit. Le site doit être servi en HTTP/HTTPS (et non ouvert comme un fichier local). Avant d’accepter des candidatures, l’adresse destinataire doit être activée depuis le message envoyé par FormSubmit.

## Mascotte de l’accueil

La page d’accueil utilise la variante `assets/quokka-ovr-costume.png` (costume violet OVR et chemise blanche). Le PNG original `assets/mascotte-homme-ovr.png` reste intact. Les yeux suivent le pointeur et clignent; aucun mouvement de bras n’est animé. Les animations sont désactivées si le visiteur préfère réduire les animations.

## Fond photographique

`assets/fond-ovr-sans-texte.png` est une version nettoyée de la photo fournie, sans titre ni logo incrusté. Elle sert de fond global sous un voile violet sombre pour préserver le contraste du contenu. Le cadrage est remonté pour rogner un peu du haut et mieux montrer le chauffeur et sa cliente.
