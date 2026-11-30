#!/usr/bin/env python3
"""Suite de tests unitaires pour le solveur de sous-réseaux FLSM & VLSM."""

from __future__ import annotations

import csv
import io
import json
import unittest

import subnetting


class TestFLSM(unittest.TestCase):
    """Tests du découpage à taille égale (Mode 1)."""

    def test_cas_reference_quatre_sous_reseaux(self) -> None:
        """Cas 1 : 192.168.10.0/24 avec 4 sous-réseaux égaux -> /26, 62 hôtes."""
        res = subnetting.calculer_flsm("192.168.10.0/24", nb_sous_reseaux=4)

        self.assertEqual(res["a_masque"]["decimal"], "255.255.255.192")
        self.assertEqual(res["a_masque"]["cidr"], "/26")
        self.assertEqual(res["b_hotes"]["utilisables_par_sous_reseau"], 62)

        cidrs = [sr["cidr"] for sr in res["c_sous_reseaux"]]
        self.assertEqual(
            cidrs,
            [
                "192.168.10.0/26",
                "192.168.10.64/26",
                "192.168.10.128/26",
                "192.168.10.192/26",
            ],
        )
        premier = res["c_sous_reseaux"][0]
        self.assertEqual(premier["premiere_utilisable"], "192.168.10.1")
        self.assertEqual(premier["derniere_utilisable"], "192.168.10.62")
        self.assertEqual(premier["broadcast"], "192.168.10.63")

    def test_nombre_non_puissance_de_deux(self) -> None:
        """3 sous-réseaux dans un /24 -> 2^2 = 4 créés dont 1 inutilisé."""
        res = subnetting.calculer_flsm("192.168.10.0/24", nb_sous_reseaux=3)

        self.assertFalse(res["parametres"]["est_puissance_de_2"])
        self.assertEqual(res["parametres"]["nb_sous_reseaux_crees"], 4)
        self.assertEqual(res["parametres"]["nb_sous_reseaux_inutilises"], 1)
        self.assertEqual(res["c_sous_reseaux"][3]["statut"], "Inutilisé")

        texte = subnetting.formater_texte(res)
        self.assertIn("4 sous-réseaux", texte)
        self.assertIn("1 resteront inutilisés", texte)

    def test_critere_hotes_minimum(self) -> None:
        """Option alternative : 25 hôtes min par sous-réseau -> /27 (30 hôtes)."""
        res = subnetting.calculer_flsm("192.168.10.0/24", min_hotes=25)

        self.assertEqual(res["a_masque"]["cidr"], "/27")
        self.assertEqual(res["a_masque"]["decimal"], "255.255.255.224")
        self.assertEqual(res["b_hotes"]["utilisables_par_sous_reseau"], 30)
        self.assertEqual(len(res["c_sous_reseaux"]), 8)

    def test_prefixe_depasse_slash_30_erreur(self) -> None:
        """Demander 100 sous-réseaux dans un /24 (nécessiterait /31) doit échouer."""
        with self.assertRaises(subnetting.SubnettingError):
            subnetting.calculer_flsm("192.168.10.0/24", nb_sous_reseaux=100)


class TestVLSM(unittest.TestCase):
    """Tests du découpage à tailles variables VLSM (Mode 2)."""

    def test_cas_reference_vlsm(self) -> None:
        """Cas 2 : 192.168.10.0/24 avec A=50, B=25, C=10, D=2."""
        besoins = subnetting.parser_besoins_vlsm("A=50,B=25,C=10,D=2")
        res = subnetting.calculer_vlsm("192.168.10.0/24", besoins)

        attendus = {
            "A": ("192.168.10.0/26", "255.255.255.192", 62, 12),
            "B": ("192.168.10.64/27", "255.255.255.224", 30, 5),
            "C": ("192.168.10.96/28", "255.255.255.240", 14, 4),
            "D": ("192.168.10.112/30", "255.255.255.252", 2, 0),
        }

        self.assertEqual(len(res["c_sous_reseaux"]), 4)
        for sr in res["c_sous_reseaux"]:
            cidr, masque, disp, inut = attendus[sr["nom"]]
            self.assertEqual(sr["cidr"], cidr)
            self.assertEqual(sr["masque"], masque)
            self.assertEqual(sr["hotes_disponibles"], disp)
            self.assertEqual(sr["hotes_inutilises"], inut)

        # Plage libre restante : .116 à .255 (140 adresses)
        self.assertEqual(res["resume"]["adresses_allouees"], 116)
        self.assertEqual(res["resume"]["adresses_libres"], 140)
        self.assertEqual(res["resume"]["plages_libres"][0]["debut"], "192.168.10.116")
        self.assertEqual(res["resume"]["plages_libres"][0]["fin"], "192.168.10.255")

    def test_ordre_origine_conserve_apres_tri_decroissant(self) -> None:
        """L'allocation trie en décroissant mais l'affichage garde l'ordre initial."""
        besoins = subnetting.parser_besoins_vlsm("Liaison=2,RH=25,Comptabilité=50,Direct=10")
        res = subnetting.calculer_vlsm("192.168.10.0/24", besoins)

        noms_affiches = [sr["nom"] for sr in res["c_sous_reseaux"]]
        self.assertEqual(noms_affiches, ["Liaison", "RH", "Comptabilité", "Direct"])

        par_nom = {sr["nom"]: sr for sr in res["c_sous_reseaux"]}
        self.assertEqual(par_nom["Comptabilité"]["cidr"], "192.168.10.0/26")
        self.assertEqual(par_nom["RH"]["cidr"], "192.168.10.64/27")
        self.assertEqual(par_nom["Direct"]["cidr"], "192.168.10.96/28")
        self.assertEqual(par_nom["Liaison"]["cidr"], "192.168.10.112/30")

    def test_cas_reference_depassement_capacite(self) -> None:
        """Cas 3 : 192.168.10.0/24 avec besoins 120, 120, 30 -> erreur de capacité."""
        besoins = subnetting.parser_besoins_vlsm("120,120,30")
        with self.assertRaises(subnetting.SubnettingError) as ctx:
            subnetting.calculer_vlsm("192.168.10.0/24", besoins)

        message = str(ctx.exception)
        self.assertIn("288", message)
        self.assertIn("256", message)

    def test_option_passerelle(self) -> None:
        """L'option passerelle ajoute 1 adresse : 30 utilisateurs -> 31+2=33 -> /26."""
        besoins = subnetting.parser_besoins_vlsm("LAN=30")
        res_sans = subnetting.calculer_vlsm("192.168.10.0/24", besoins, passerelle=False)
        res_avec = subnetting.calculer_vlsm("192.168.10.0/24", besoins, passerelle=True)

        self.assertEqual(res_sans["c_sous_reseaux"][0]["cidr"], "192.168.10.0/27")
        self.assertEqual(res_avec["c_sous_reseaux"][0]["cidr"], "192.168.10.0/26")
        self.assertEqual(res_avec["c_sous_reseaux"][0]["effectif_avec_passerelle"], 31)


class TestValidationEtExports(unittest.TestCase):
    """Tests de validation d'entrées et des exports JSON/CSV/CLI."""

    def test_cidr_invalide_et_bits_hotes(self) -> None:
        """Rejette les CIDR invalides, préfixes > /30 et bits d'hôtes non nuls."""
        for invalide in ["192.168.10.0", "999.0.0.0/24", "192.168.10.5/24", "192.168.10.0/31"]:
            with self.assertRaises(subnetting.SubnettingError):
                subnetting.valider_reseau_cidr(invalide)

    def test_besoins_negatifs_ou_nuls(self) -> None:
        """Rejette les besoins <= 0 ou non numériques."""
        for mauvais in ["A=0", "A=-5", "A=abc", ""]:
            with self.assertRaises(subnetting.SubnettingError):
                subnetting.parser_besoins_vlsm(mauvais)

    def test_exports_json_et_csv(self) -> None:
        """Vérifie la validité des exports JSON et CSV."""
        besoins = subnetting.parser_besoins_vlsm("A=50,B=25")
        res = subnetting.calculer_vlsm("192.168.10.0/24", besoins)

        donnees_json = json.loads(subnetting.formater_json(res))
        self.assertEqual(donnees_json["mode"], "VLSM")
        self.assertEqual(len(donnees_json["c_sous_reseaux"]), 2)

        lecteur = list(csv.DictReader(io.StringIO(subnetting.formater_csv(res))))
        self.assertEqual(len(lecteur), 2)
        self.assertEqual(lecteur[0]["nom"], "A")
        self.assertEqual(lecteur[0]["cidr"], "192.168.10.0/26")

    def test_cli_json_retour_zero(self) -> None:
        """Exécute main() avec arguments CLI et vérifie le code retour."""
        code = subnetting.main(["--reseau", "192.168.10.0/24", "--nombre", "4", "--json"])
        self.assertEqual(code, 0)

        code_err = subnetting.main(
            ["--reseau", "192.168.10.0/24", "--besoins", "120,120,30"]
        )
        self.assertEqual(code_err, 1)


if __name__ == "__main__":
    unittest.main()
