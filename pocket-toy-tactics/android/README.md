# Application Android (hors ligne)

Une enveloppe Android minimale : une `WebView` qui charge le jeu embarqué (`app/src/main/assets/www/index.html`, produit par `web/build.py`), plus un pont réseau natif exposé à la page sous le nom `window.PTTNative`.

## Jouer à deux sans Internet

| Liaison | Fonctionnement | En mode avion |
|---|---|---|
| **Bluetooth** | socket RFCOMM directe entre les deux téléphones. L'hôte se rend visible, l'autre le cherche et le choisit dans la liste. Pas d'appairage nécessaire sur la plupart des téléphones. | oui, en réactivant le Bluetooth |
| **Wi-Fi / partage de connexion** | TCP sur le réseau local. Partie trouvée automatiquement (DNS-SD), ou en tapant l'adresse affichée par l'hôte. Fonctionne sur un routeur sans Internet ou sur le partage de connexion d'un des deux téléphones. | oui, en réactivant le Wi-Fi |

Seuls les coups circulent (quelques dizaines d'octets) : chaque téléphone les rejoue avec le même moteur déterministe. Les états complets ne sont échangés qu'au démarrage, à la reprise, ou pour combler un trou. En cas de coupure, le téléphone qui a rejoint la partie se reconnecte tout seul toutes les 4 s, et la partie reprend là où elle en était (sauvegarde locale sur chaque téléphone).

Uniquement des API Android standard : pas besoin des services Google Play. Android 7.0 (API 24) minimum.

## Compiler

GitHub Actions (`.github/workflows/pocket-toy-tactics-android.yml`) construit l'APK à chaque push qui touche `pocket-toy-tactics/` et le publie dans une Release `ptt-apk-N`, avec le journal de compilation.

En local, avec le SDK Android et Gradle 8.9 :

```bash
python3 web/build.py
cd android && gradle assembleRelease
```

L'APK est signé avec une **clé de test publique** (`app/ptt-test.keystore`, mot de passe `pockettoy`), pour qu'une nouvelle version s'installe par-dessus l'ancienne. Ce n'est pas un secret : pour une publication sur un store, il faut une clé privée.

## État

* Compilé et empaqueté par la CI. Le code Java est aussi vérifié localement contre l'API Android 14.
* Le protocole et l'interface hors ligne sont testés de bout en bout dans un navigateur, avec un faux pont qui relie deux onglets.
* **Non testé sur de vrais téléphones** au moment de l'écriture : les comportements Bluetooth et Wi-Fi varient selon les constructeurs. Les retours de test sont les bienvenus.
