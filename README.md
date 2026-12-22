# TVFlix

Site de chaînes de télévision du monde entier, de films et de musique libres de droit.

## Contenu du dossier

| Fichier | Rôle |
| --- | --- |
| `index.html` | Le site complet (une seule page). On peut l'ouvrir directement dans un navigateur. |
| `scripts/select-channels.mjs` | Choisit, pour chaque pays, les chaînes dont on récupère les programmes (les officielles d'abord). |
| `scripts/build-epg.mjs` | Transforme les programmes en petits fichiers par pays et ajoute les notes TMDB. |
| `.github/workflows/nightly.yml` | L'automatisation GitHub : chaque nuit, programmes + notes + mise en ligne. |
| `tvflix-healthcheck.mjs` | Test de l'état des flux vidéo (étape 3 du prototype). |

## Programme TV : maquette ou vraies données ?

- Ouvert depuis l'ordinateur (double-clic sur `index.html`), l'onglet Programme TV affiche la **maquette** : programmes d'exemple.
- Une fois en ligne sur GitHub Pages, il affiche les **vrais programmes**, mis à jour chaque nuit.

## Mes chaînes et Vues récemment

- Le cœur d'une chaîne l'ajoute à la rangée « Mes chaînes », en haut de l'onglet TV en direct, avec le programme en cours et le suivant.
- Dans le Programme TV, le bouton « ❤ Mes chaînes » n'affiche que ces chaînes, tous pays confondus.
- « Vues récemment » garde les 12 dernières chaînes dont l'image a vraiment démarré.
- Tout est enregistré dans le navigateur du visiteur (`localStorage`, clés `tvflix-favoris` et `tvflix-recents`) : pas de compte, mais les favoris ne passent pas d'un appareil à l'autre.

## Mise en ligne (une seule fois)

1. Créer un compte gratuit sur GitHub, puis un dépôt **public** nommé `tvflix` et y mettre ces fichiers.
2. Facultatif, pour les étoiles : créer un compte TMDB, demander une clé d'API (usage non commercial) et copier le « jeton d'accès en lecture ».
3. Dans le dépôt GitHub : **Settings → Secrets and variables → Actions → New repository secret**. Nom : `TMDB_TOKEN`, valeur : le jeton TMDB.
4. Dans le dépôt GitHub : **Settings → Pages → Source : GitHub Actions**.
5. Onglet **Actions → Mise à jour nocturne → Run workflow**. Compter environ une heure.
6. Le site est alors en ligne à l'adresse `https://<votre-pseudo>.github.io/tvflix/`.

## Pour TMDB

Les notes viennent de l'API TMDB, gratuite pour un site non commercial. Si le site gagne un jour de l'argent (publicité, dons réguliers…), il faudra une licence commerciale TMDB. Le logo TMDB doit aussi apparaître sur le site : il est à ajouter.
