# Budgetisation Android 0.17 · recette et mise en ligne

## Contenu de la livraison

La version réunit l’accueil et les widgets Android, le simulateur et les arbitrages, la déclaration et le rapprochement des paiements, l’intégration Agenda, le suivi Stock et la lecture Voyage sur Android et dans Cagnottes. Le commit rassemble le code, la configuration, les dépendances, la migration SQL et les guides. Les scripts de recette modifiés, les captures, les APK et les exports restent disponibles localement.

## Résultats de la recette fictive

| Vérification | Résultat attendu et observé |
| --- | --- |
| Stock partagé | Un signalement Android est retrouvé par le second client Android et par la lecture web. Le catalogue est récupéré en pages bornées. |
| Sortie et arbitrage | Un repas à 45 € et un Uber à 18 € produisent une carte à deux lignes de 63 €. Avec 12 € en Transport, l’arbitrage propose de couvrir 6 €. |
| Paiement et reprise | La même carte passe à 70 € déclarés. La nouvelle tentative conserve l’identité de l’opération et le calcul retient une seule dépense de 70 € après rapprochement. Le repas est rapproché à 52 € et l’Uber à 18 €. |
| Agenda et reprise | Un créneau est enregistré. Une réponse perdue est suivie d’une reprise qui conserve un seul événement. Le report de décembre à janvier et l’annulation conservent l’acompte et sa date réelle. |
| Voyage et relevé | Le rendez-vous et la déclaration laissent la couverture bancaire au 6 décembre. Après le relevé fictif du 13 décembre, les billets sont financés et le sac devient le prochain cap, à 42 % et avec 80 € à financer. |
| Migration et accès | La migration passe dans PostgreSQL isolé. Deux utilisateurs authentifiés accèdent chacun à leur propre connexion Agenda. La lecture anonyme est refusée. |

La recette utilise `check-consumables-mobile.mjs`, `check-mobile-journey.mjs`, `check-mobile-payment.mjs` et `check-outing-agenda.mjs`. Les fichiers de recette restent dans l’espace de travail.

La compilation Next.js de production et le contrôle HTTP local passent. Agenda, Budget, Paiement, Stock Android et OCR répondent `401` pour une demande anonyme. Les pages Agenda et Cagnottes redirigent vers la connexion. Le serveur refuse une demande OCR venant d’une autre origine.

Les contrôles Android de la 0.17 ont utilisé l’émulateur Android 15 avec les trois widgets sur une même page du lanceur. La recette sur Xiaomi et Samsung reste à faire.

## Migration Supabase à valider

La migration [20261212000835_phase2_google_agenda.sql](../../supabase/migrations/20261212000835_phase2_google_agenda.sql) exécute deux changements.

- Elle crée `public.phase2_google_agenda_connections` avec une ligne par utilisateur et une date de mise à jour. La ligne contient la connexion chiffrée côté serveur. La politique de sécurité autorise un utilisateur authentifié à lire, créer, modifier et supprimer sa propre ligne. La suppression d’un utilisateur entraîne celle de sa ligne de connexion. [Sécurité par ligne dans Supabase](https://supabase.com/docs/guides/database/postgres/row-level-security)
- Elle ajoute un index GIN sur `context → agenda → paymentMonths` dans `public.phase2_planned_expenses`. Il sert à retrouver les cartes dont des paiements restent rattachés à un autre mois après un report. Le SQL crée ces objets de schéma sans réécriture applicative des opérations, des soldes ni des cagnottes.

Avant validation, vérifier en lecture seule l’historique des migrations de la base cible, la présence de `phase2_planned_expenses` et le créneau de création de l’index. Appliquer la migration versionnée après validation humaine conformément à [AGENTS.md](../../AGENTS.md). Vérifier ensuite la table, la politique et l’index dans le catalogue PostgreSQL.

## Configuration Google Agenda

Utiliser un client OAuth Google de type **Application Web** avec l’API Google Calendar activée. En mode test, ajouter les comptes concernés à l’écran de consentement. En production, enregistrer l’URI `https://budgetisation-tan.vercel.app/api/agenda/google-callback`. Pour une recette sur un autre domaine, enregistrer son URI exacte et utiliser cette origine dans sa configuration. [Configuration OAuth côté serveur](https://developers.google.com/identity/protocols/oauth2/web-server)

| Variable serveur | Valeur attendue |
| --- | --- |
| `GOOGLE_AGENDA_CLIENT_ID` | Identifiant du client Web |
| `GOOGLE_AGENDA_CLIENT_SECRET` | Secret du client Web, dans les variables du projet Vercel |
| `GOOGLE_AGENDA_ORIGIN` | `https://budgetisation-tan.vercel.app` en production |
| `GOOGLE_AGENDA_ENCRYPTION_KEY` | Clé dédiée de 32 octets aléatoires encodés en 64 caractères hexadécimaux, à conserver pour les connexions existantes |

Le guide [Google Agenda dans Budgetisation](../specs/GOOGLE_AGENDA_SETUP.md) décrit le consentement par compte, la sélection des calendriers et les essais de reprise. Après publication et connexion à Budgetisation, chaque utilisateur autorise son propre compte Google.

## Contrôles de mise en ligne

1. Relever le déploiement Vercel actuellement servi par le domaine et la révision Git de référence. Si un aperçu isolé devient disponible, le relier à une base de recette et rejouer le scénario fictif avant la promotion. [Environnements Vercel](https://vercel.com/docs/deployments/environments)
2. Après validation de la migration et configuration des variables serveur, publier la révision validée. Depuis le domaine public, vérifier que les routes `/api/agenda`, `/api/mobile/budget` et `/api/mobile/budget/payment` répondent au contrôle d’authentification. Contrôler aussi les pages Agenda et Cagnottes.
3. Avec un compte de test autorisé, vérifier les états de connexion Agenda, tester un ticket fictif via la reconnaissance OCR, et retrouver un signalement Stock depuis Android dans le web. Ouvrir un aperçu du Budget et vérifier que **Banque au…** correspond à la couverture réellement importée.
4. Sur une carte de test, vérifier le lien Agenda, la reprise après une coupure, la déclaration et le rapprochement. Comparer les lignes et le total du mois. Vérifier la synthèse Voyage avec un poste à chiffrer alors que les postes chiffrés sont couverts.
5. Si un incident justifie de revenir à la version précédente, repointer le domaine vers le dernier déploiement validé puis vérifier les routes principales. Conserver les objets Supabase et les écritures effectuées pendant l’essai pour vérifier leurs effets avant toute intervention sur la base.

### État au 12 décembre 2026

Sur Vercel, les derniers déploiements de production viennent de `main`. Les aperçus et les variables de recette Supabase identifiés concernent d’autres branches. La recette de cette version a donc utilisé le foyer fictif local. En production, les sondes du jour renvoient `404` sur les API Agenda et Paiement et `401` sur la lecture Budget anonyme. La migration, la publication et le consentement Google restent à valider sur l’environnement réel.

Le domaine de production pointe vers le déploiement `dpl_DuxapAA9Rx7aMemGg7e8Vruf7XSh` au moment de ce contrôle. Confirmer cette référence juste avant la bascule pour disposer du bon point de retour.
