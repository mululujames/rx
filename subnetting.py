#!/usr/bin/env python3
"""Solveur pédagogique d'exercices de découpage en sous-réseaux IPv4 (FLSM & VLSM).

Ce module utilise uniquement la bibliothèque standard Python 3 (sans dépendance
externe ni accès réseau) pour calculer :
- Mode 1 : découpage en sous-réseaux de taille égale (par nombre de sous-réseaux
  ou par nombre minimum d'hôtes par sous-réseau).
- Mode 2 : découpage en sous-réseaux de tailles différentes (VLSM) à partir
  d'une liste de besoins nommés en utilisateurs/hôtes.
"""

from __future__ import annotations

import argparse
import csv
import io
import ipaddress
import json
import math
import sys
from dataclasses import asdict, dataclass
from typing import Any, Sequence


class SubnettingError(ValueError):
    """Erreur métier levée lors d'une entrée invalide ou d'un dépassement."""


@dataclass(frozen=True)
class BesoinVLSM:
    """Représente un besoin utilisateur pour un sous-réseau VLSM."""

    nom: str
    utilisateurs: int
    ordre_origine: int


@dataclass(frozen=True)
class SousReseauFLSM:
    """Résultat d'un sous-réseau généré en mode taille égale (FLSM)."""

    index: int
    cidr: str
    adresse_reseau: str
    masque: str
    prefixe: int
    premiere_utilisable: str
    derniere_utilisable: str
    broadcast: str
    hotes_utilisables: int
    taille_bloc: int
    statut: str


@dataclass(frozen=True)
class SousReseauVLSM:
    """Résultat d'un sous-réseau alloué en mode VLSM."""

    ordre_origine: int
    ordre_allocation: int
    nom: str
    utilisateurs_demandes: int
    effectif_avec_passerelle: int
    cidr: str
    adresse_reseau: str
    masque: str
    prefixe: int
    premiere_utilisable: str
    derniere_utilisable: str
    broadcast: str
    hotes_disponibles: int
    hotes_inutilises: int
    taille_bloc: int
    bits_hotes: int


@dataclass(frozen=True)
class PlageLibre:
    """Représente une plage contiguë d'adresses IPv4 encore disponibles."""

    debut: str
    fin: str
    nb_adresses: int
    blocs_cidr: list[str]


def valider_reseau_cidr(reseau_cidr: str) -> ipaddress.IPv4Network:
    """Valide une chaîne CIDR IPv4 stricte et vérifie qu'elle est découpable.

    Args:
        reseau_cidr: Chaîne au format ``A.B.C.D/P`` (ex. ``192.168.10.0/24``).

    Returns:
        Objet ``ipaddress.IPv4Network`` validé.

    Raises:
        SubnettingError: Si la syntaxe est invalide, si des bits d'hôtes sont
            positionnés, ou si le préfixe est supérieur à ``/30``.
    """
    texte = reseau_cidr.strip()
    if "/" not in texte:
        raise SubnettingError(
            f"Notation CIDR invalide : '{reseau_cidr}'. "
            "Le préfixe est obligatoire (exemple : 192.168.10.0/24)."
        )

    try:
        reseau = ipaddress.IPv4Network(texte, strict=True)
    except ValueError as exc:
        try:
            reseau_souple = ipaddress.IPv4Network(texte, strict=False)
            raise SubnettingError(
                f"Adresse réseau invalide : '{reseau_cidr}' contient des bits d'hôtes. "
                f"Utilisez l'adresse réseau canonique '{reseau_souple}'."
            ) from exc
        except ValueError:
            raise SubnettingError(
                f"Réseau IPv4 CIDR invalide : '{reseau_cidr}' ({exc})."
            ) from exc

    if reseau.prefixlen > 30:
        raise SubnettingError(
            f"Préfixe /{reseau.prefixlen} trop long : un réseau /{reseau.prefixlen} "
            "ne peut pas être découpé en sous-réseaux utilisables (maximum /30)."
        )

    return reseau


def _est_puissance_de_deux(valeur: int) -> bool:
    """Retourne True si ``valeur`` est une puissance de 2 strictement positive."""
    return valeur > 0 and (valeur & (valeur - 1)) == 0


def _calculer_pas_incrementation(prefixe: int, masque: ipaddress.IPv4Address) -> dict[str, Any]:
    """Calcule l'octet critique et le pas d'incrémentation pour un préfixe donné."""
    octets_masque = [int(o) for o in str(masque).split(".")]
    octet_index = min(3, prefixe // 8)
    if prefixe % 8 == 0 and prefixe > 0:
        octet_index = (prefixe // 8) - 1
    pas = 256 - octets_masque[octet_index]
    return {
        "octet_numero": octet_index + 1,
        "valeur_octet_masque": octets_masque[octet_index],
        "pas": pas,
    }


def calculer_flsm(
    reseau_cidr: str,
    nb_sous_reseaux: int | None = None,
    min_hotes: int | None = None,
) -> dict[str, Any]:
    """Résout un exercice de découpage en sous-réseaux à taille égale (FLSM).

    On doit fournir soit ``nb_sous_reseaux``, soit ``min_hotes``.

    Args:
        reseau_cidr: Réseau IPv4 initial en notation CIDR.
        nb_sous_reseaux: Nombre souhaité de sous-réseaux (entier >= 1).
        min_hotes: Nombre minimum d'hôtes utilisables par sous-réseau (entier >= 1).

    Returns:
        Dictionnaire structuré contenant les résultats (sections a, b, c,
        explications pédagogiques et résumé).

    Raises:
        SubnettingError: Si les paramètres sont invalides ou si le découpage
            dépasse le préfixe maximal ``/30``.
    """
    reseau = valider_reseau_cidr(reseau_cidr)

    if (nb_sous_reseaux is None and min_hotes is None) or (
        nb_sous_reseaux is not None and min_hotes is not None
    ):
        raise SubnettingError(
            "En mode taille égale, spécifiez exactement un critère : "
            "soit le nombre de sous-réseaux, soit le nombre minimum d'hôtes."
        )

    if nb_sous_reseaux is not None:
        if nb_sous_reseaux < 1:
            raise SubnettingError(
                f"Le nombre de sous-réseaux doit être >= 1 (reçu : {nb_sous_reseaux})."
            )
        critere = "nb_sous_reseaux"
        bits_empruntes = 0 if nb_sous_reseaux == 1 else math.ceil(math.log2(nb_sous_reseaux))
        nouveau_prefixe = reseau.prefixlen + bits_empruntes
        if nouveau_prefixe > 30:
            max_sr = 2 ** (30 - reseau.prefixlen)
            raise SubnettingError(
                f"Impossible de créer {nb_sous_reseaux} sous-réseaux dans {reseau} : "
                f"il faudrait emprunter {bits_empruntes} bits, ce qui donne un préfixe "
                f"/{nouveau_prefixe} (> /30). Maximum possible dans {reseau} : "
                f"{max_sr} sous-réseaux (/30)."
            )
        nb_demandes = nb_sous_reseaux
    else:
        assert min_hotes is not None
        if min_hotes < 1:
            raise SubnettingError(
                f"Le nombre minimum d'hôtes doit être >= 1 (reçu : {min_hotes})."
            )
        critere = "min_hotes"
        bits_hotes_requis = max(2, math.ceil(math.log2(min_hotes + 2)))
        nouveau_prefixe = 32 - bits_hotes_requis
        if nouveau_prefixe < reseau.prefixlen:
            hotes_max_reseau = (2 ** (32 - reseau.prefixlen)) - 2
            raise SubnettingError(
                f"Le réseau {reseau} ne contient pas assez d'adresses pour "
                f"{min_hotes} hôtes par sous-réseau (capacité maximale du réseau : "
                f"{hotes_max_reseau} hôtes)."
            )
        if nouveau_prefixe > 30:
            raise SubnettingError(
                f"Le préfixe calculé /{nouveau_prefixe} dépasse la limite /30."
            )
        bits_empruntes = nouveau_prefixe - reseau.prefixlen
        nb_demandes = 2 ** bits_empruntes

    nb_crees = 2 ** bits_empruntes
    nb_inutilises = nb_crees - nb_demandes
    est_puissance_2 = _est_puissance_de_deux(nb_demandes)

    bits_hotes = 32 - nouveau_prefixe
    taille_bloc = 2 ** bits_hotes
    hotes_utilisables = taille_bloc - 2

    sous_reseaux_obj = list(reseau.subnets(new_prefix=nouveau_prefixe))
    masque_obj = sous_reseaux_obj[0].netmask
    info_pas = _calculer_pas_incrementation(nouveau_prefixe, masque_obj)

    sous_reseaux: list[SousReseauFLSM] = []
    for idx, sr in enumerate(sous_reseaux_obj, start=1):
        premiere = str(ipaddress.IPv4Address(int(sr.network_address) + 1))
        derniere = str(ipaddress.IPv4Address(int(sr.broadcast_address) - 1))
        statut = "Utilisé" if idx <= nb_demandes else "Inutilisé"
        sous_reseaux.append(
            SousReseauFLSM(
                index=idx,
                cidr=str(sr),
                adresse_reseau=str(sr.network_address),
                masque=str(masque_obj),
                prefixe=nouveau_prefixe,
                premiere_utilisable=premiere,
                derniere_utilisable=derniere,
                broadcast=str(sr.broadcast_address),
                hotes_utilisables=hotes_utilisables,
                taille_bloc=taille_bloc,
                statut=statut,
            )
        )

    explications: list[str] = []
    if critere == "nb_sous_reseaux":
        explications.append(
            f"1. Bits à emprunter : pour obtenir au moins {nb_demandes} sous-réseau(x), "
            f"on calcule n = ceil(log2({nb_demandes})) = {bits_empruntes} bit(s) "
            f"(car 2^{bits_empruntes} = {nb_crees} >= {nb_demandes})."
        )
        explications.append(
            f"2. Nouveau préfixe et masque : /{reseau.prefixlen} + {bits_empruntes} "
            f"= /{nouveau_prefixe}, soit le masque {masque_obj}."
        )
    else:
        explications.append(
            f"1. Bits d'hôtes requis : pour héberger au moins {min_hotes} hôte(s), "
            f"il faut 2^h - 2 >= {min_hotes}, donc h = ceil(log2({min_hotes} + 2)) "
            f"= {bits_hotes} bit(s) (2^{bits_hotes} - 2 = {hotes_utilisables} hôtes)."
        )
        explications.append(
            f"2. Nouveau préfixe et bits empruntés : 32 - {bits_hotes} = /{nouveau_prefixe} "
            f"(masque {masque_obj}), soit {bits_empruntes} bit(s) emprunté(s) "
            f"au réseau /{reseau.prefixlen} ({nb_crees} sous-réseaux égaux)."
        )

    explications.append(
        f"3. Hôtes utilisables par sous-réseau : h = 32 - {nouveau_prefixe} = "
        f"{bits_hotes} bits d'hôtes, soit 2^{bits_hotes} - 2 = {hotes_utilisables} "
        "adresses utilisables (on retire l'adresse réseau et l'adresse de broadcast)."
    )
    explications.append(
        f"4. Taille du bloc et pas d'incrémentation : chaque sous-réseau contient "
        f"2^{bits_hotes} = {taille_bloc} adresses. Sur l'octet n°{info_pas['octet_numero']} "
        f"(valeur du masque = {info_pas['valeur_octet_masque']}), le pas "
        f"d'incrémentation est 256 - {info_pas['valeur_octet_masque']} = {info_pas['pas']}."
    )
    if not est_puissance_2:
        explications.append(
            f"5. Sous-réseaux excédentaires : {nb_demandes} n'est pas une puissance de 2 ; "
            f"2^{bits_empruntes} = {nb_crees} sous-réseaux seront donc créés, dont "
            f"{nb_inutilises} resteront inutilisés."
        )

    adresses_utilisees = nb_demandes * taille_bloc
    taux_utilisation = (adresses_utilisees / reseau.num_addresses) * 100.0

    return {
        "mode": "FLSM",
        "critere": critere,
        "reseau_initial": {
            "cidr": str(reseau),
            "adresse_reseau": str(reseau.network_address),
            "masque": str(reseau.netmask),
            "prefixe": reseau.prefixlen,
            "adresses_totales": reseau.num_addresses,
        },
        "parametres": {
            "nb_sous_reseaux_demandes": nb_demandes,
            "nb_sous_reseaux_crees": nb_crees,
            "nb_sous_reseaux_inutilises": nb_inutilises,
            "est_puissance_de_2": est_puissance_2,
            "min_hotes_demandes": min_hotes,
            "bits_empruntes": bits_empruntes,
            "bits_hotes": bits_hotes,
            "taille_bloc": taille_bloc,
            "pas_incrementation": info_pas,
        },
        "a_masque": {
            "decimal": str(masque_obj),
            "cidr": f"/{nouveau_prefixe}",
            "prefixe": nouveau_prefixe,
        },
        "b_hotes": {
            "utilisables_par_sous_reseau": hotes_utilisables,
            "formule": f"2^{bits_hotes} - 2 = {hotes_utilisables}",
        },
        "c_sous_reseaux": [asdict(sr) for sr in sous_reseaux],
        "explication": explications,
        "resume": {
            "sous_reseaux_utilises": nb_demandes,
            "sous_reseaux_crees": nb_crees,
            "sous_reseaux_inutilises": nb_inutilises,
            "adresses_totales": reseau.num_addresses,
            "adresses_allouees": adresses_utilisees,
            "adresses_libres": reseau.num_addresses - adresses_utilisees,
            "taux_utilisation_pct": round(taux_utilisation, 2),
        },
    }


def parser_besoins_vlsm(chaine_besoins: str) -> list[BesoinVLSM]:
    """Analyse une chaîne CLI décrivant les besoins VLSM.

    Formats acceptés, séparés par des virgules :
    - ``Nom=50`` ou ``Nom:50``
    - ``50`` (nom attribué automatiquement : ``Sous-réseau 1``, etc.)

    Args:
        chaine_besoins: Chaîne brute passée à ``--besoins``.

    Returns:
        Liste ordonnée d'objets ``BesoinVLSM``.

    Raises:
        SubnettingError: Si la chaîne est vide, mal formée ou contient un
            nombre d'utilisateurs invalide (<= 0).
    """
    elements = [elem.strip() for elem in chaine_besoins.split(",") if elem.strip()]
    if not elements:
        raise SubnettingError(
            "La liste des besoins VLSM est vide. "
            "Exemple attendu : \"Comptabilité=50,RH=25,Direct=10,Liaison=2\"."
        )

    besoins: list[BesoinVLSM] = []
    for idx, elem in enumerate(elements, start=1):
        if "=" in elem:
            nom_brut, valeur_brut = elem.split("=", 1)
        elif ":" in elem:
            nom_brut, valeur_brut = elem.split(":", 1)
        else:
            nom_brut, valeur_brut = f"Sous-réseau {idx}", elem

        nom = nom_brut.strip() or f"Sous-réseau {idx}"
        try:
            utilisateurs = int(valeur_brut.strip())
        except ValueError as exc:
            raise SubnettingError(
                f"Nombre d'utilisateurs invalide pour '{elem}' : "
                "un entier >= 1 est attendu."
            ) from exc

        if utilisateurs < 1:
            raise SubnettingError(
                f"Besoin invalide pour '{nom}' ({utilisateurs}) : "
                "le nombre d'utilisateurs doit être un entier >= 1."
            )

        besoins.append(BesoinVLSM(nom=nom, utilisateurs=utilisateurs, ordre_origine=idx))

    return besoins


def _calculer_plages_libres(
    reseau: ipaddress.IPv4Network,
    intervalles_alloues: Sequence[tuple[int, int]],
) -> list[PlageLibre]:
    """Calcule les plages contiguës non allouées à l'intérieur du réseau initial."""
    debut_reseau = int(reseau.network_address)
    fin_reseau = int(reseau.broadcast_address)

    curseur = debut_reseau
    plages: list[PlageLibre] = []

    for debut_bloc, fin_bloc in sorted(intervalles_alloues):
        if debut_bloc > curseur:
            ip_debut = ipaddress.IPv4Address(curseur)
            ip_fin = ipaddress.IPv4Address(debut_bloc - 1)
            cidrs = [
                str(net) for net in ipaddress.summarize_address_range(ip_debut, ip_fin)
            ]
            plages.append(
                PlageLibre(
                    debut=str(ip_debut),
                    fin=str(ip_fin),
                    nb_adresses=debut_bloc - curseur,
                    blocs_cidr=cidrs,
                )
            )
        curseur = max(curseur, fin_bloc + 1)

    if curseur <= fin_reseau:
        ip_debut = ipaddress.IPv4Address(curseur)
        ip_fin = ipaddress.IPv4Address(fin_reseau)
        cidrs = [str(net) for net in ipaddress.summarize_address_range(ip_debut, ip_fin)]
        plages.append(
            PlageLibre(
                debut=str(ip_debut),
                fin=str(ip_fin),
                nb_adresses=(fin_reseau - curseur) + 1,
                blocs_cidr=cidrs,
            )
        )

    return plages


def calculer_vlsm(
    reseau_cidr: str,
    besoins: Sequence[BesoinVLSM],
    passerelle: bool = False,
) -> dict[str, Any]:
    """Résout un exercice de découpage en sous-réseaux de tailles variables (VLSM).

    Args:
        reseau_cidr: Réseau IPv4 de départ en notation CIDR.
        besoins: Séquence de besoins ``BesoinVLSM`` (avec entier >= 1).
        passerelle: Si ``True``, ajoute 1 adresse pour la passerelle à chaque besoin.

    Returns:
        Dictionnaire structuré contenant les sous-réseaux (dans l'ordre d'origine),
        les explications pédagogiques et le résumé d'occupation de l'espace.

    Raises:
        SubnettingError: En cas de CIDR invalide, de besoin <= 0, de préfixe
            > /30 ou de dépassement de capacité du réseau initial.
    """
    reseau = valider_reseau_cidr(reseau_cidr)

    if not besoins:
        raise SubnettingError("Au moins un besoin de sous-réseau est requis en mode VLSM.")

    elements_prepares: list[dict[str, Any]] = []
    total_adresses_demandees = 0

    for besoin in besoins:
        if besoin.utilisateurs < 1:
            raise SubnettingError(
                f"Besoin invalide pour '{besoin.nom}' ({besoin.utilisateurs}) : "
                "le nombre d'utilisateurs doit être un entier >= 1."
            )

        effectif = besoin.utilisateurs + (1 if passerelle else 0)
        bits_hotes = max(2, math.ceil(math.log2(effectif + 2)))
        prefixe = 32 - bits_hotes

        if prefixe > 30:
            raise SubnettingError(
                f"Préfixe calculé /{prefixe} supérieur à /30 pour '{besoin.nom}'."
            )

        taille_bloc = 2 ** bits_hotes
        total_adresses_demandees += taille_bloc
        elements_prepares.append(
            {
                "besoin": besoin,
                "effectif": effectif,
                "bits_hotes": bits_hotes,
                "prefixe": prefixe,
                "taille_bloc": taille_bloc,
            }
        )

    if total_adresses_demandees > reseau.num_addresses:
        manque = total_adresses_demandees - reseau.num_addresses
        raise SubnettingError(
            f"Capacité insuffisante dans le réseau {reseau} : "
            f"{total_adresses_demandees} adresses demandées au total pour "
            f"{reseau.num_addresses} adresses disponibles (il manque {manque} adresses)."
        )

    # Tri par taille de bloc décroissante (plus grand besoin en premier)
    elements_tries = sorted(
        elements_prepares,
        key=lambda item: (-item["taille_bloc"], item["besoin"].ordre_origine),
    )

    curseur = int(reseau.network_address)
    fin_reseau = int(reseau.broadcast_address)
    alloues: list[SousReseauVLSM] = []
    intervalles: list[tuple[int, int]] = []
    explications: list[str] = [
        "Méthode VLSM : on trie d'abord les besoins par taille décroissante afin "
        "d'aligner chaque bloc sur une frontière multiple de sa taille sans fragmentation."
    ]

    for ordre_alloc, item in enumerate(elements_tries, start=1):
        besoin = item["besoin"]
        effectif = item["effectif"]
        bits_hotes = item["bits_hotes"]
        prefixe = item["prefixe"]
        taille_bloc = item["taille_bloc"]

        # Alignement du curseur sur un multiple de taille_bloc
        if curseur % taille_bloc != 0:
            curseur += taille_bloc - (curseur % taille_bloc)

        fin_bloc = curseur + taille_bloc - 1
        if fin_bloc > fin_reseau:
            manque = fin_bloc - fin_reseau
            raise SubnettingError(
                f"Capacité insuffisante dans {reseau} lors de l'allocation de "
                f"'{besoin.nom}' (/{prefixe}, {taille_bloc} adresses) : "
                f"{total_adresses_demandees} adresses demandées pour "
                f"{reseau.num_addresses} disponibles (dépassement de {manque} adresses)."
            )

        sr = ipaddress.IPv4Network((curseur, prefixe))
        premiere = str(ipaddress.IPv4Address(curseur + 1))
        derniere = str(ipaddress.IPv4Address(fin_bloc - 1))
        hotes_disponibles = taille_bloc - 2
        hotes_inutilises = hotes_disponibles - effectif

        alloues.append(
            SousReseauVLSM(
                ordre_origine=besoin.ordre_origine,
                ordre_allocation=ordre_alloc,
                nom=besoin.nom,
                utilisateurs_demandes=besoin.utilisateurs,
                effectif_avec_passerelle=effectif,
                cidr=str(sr),
                adresse_reseau=str(sr.network_address),
                masque=str(sr.netmask),
                prefixe=prefixe,
                premiere_utilisable=premiere,
                derniere_utilisable=derniere,
                broadcast=str(sr.broadcast_address),
                hotes_disponibles=hotes_disponibles,
                hotes_inutilises=hotes_inutilises,
                taille_bloc=taille_bloc,
                bits_hotes=bits_hotes,
            )
        )
        intervalles.append((curseur, fin_bloc))

        detail_passerelle = (
            f"{besoin.utilisateurs} + 1 (passerelle) = {effectif}"
            if passerelle
            else f"{effectif}"
        )
        explications.append(
            f"{ordre_alloc}. {besoin.nom} : {detail_passerelle} utilisateur(s) "
            f"+ 2 (réseau & broadcast) = {effectif + 2} -> "
            f"2^{bits_hotes} = {taille_bloc} adresses -> /{prefixe} ({sr.netmask}), "
            f"alloué en {sr} ({hotes_disponibles} hôtes disponibles, "
            f"{hotes_inutilises} inutilisé(s))."
        )

        curseur = fin_bloc + 1

    # Rétablir l'ordre d'origine pour l'affichage final
    alloues_ordre_origine = sorted(alloues, key=lambda x: x.ordre_origine)
    plages_libres = _calculer_plages_libres(reseau, intervalles)
    adresses_libres = sum(p.nb_adresses for p in plages_libres)
    taux_utilisation = (total_adresses_demandees / reseau.num_addresses) * 100.0

    return {
        "mode": "VLSM",
        "passerelle_incluse": passerelle,
        "reseau_initial": {
            "cidr": str(reseau),
            "adresse_reseau": str(reseau.network_address),
            "masque": str(reseau.netmask),
            "prefixe": reseau.prefixlen,
            "adresses_totales": reseau.num_addresses,
        },
        "a_masques": [
            {
                "nom": s.nom,
                "masque": s.masque,
                "cidr": f"/{s.prefixe}",
                "taille_bloc": s.taille_bloc,
            }
            for s in alloues_ordre_origine
        ],
        "b_hotes": [
            {
                "nom": s.nom,
                "utilisateurs_demandes": s.utilisateurs_demandes,
                "effectif_avec_passerelle": s.effectif_avec_passerelle,
                "hotes_disponibles": s.hotes_disponibles,
                "hotes_inutilises": s.hotes_inutilises,
            }
            for s in alloues_ordre_origine
        ],
        "c_sous_reseaux": [asdict(s) for s in alloues_ordre_origine],
        "explication": explications,
        "resume": {
            "nb_sous_reseaux": len(alloues_ordre_origine),
            "adresses_totales": reseau.num_addresses,
            "adresses_allouees": total_adresses_demandees,
            "adresses_libres": adresses_libres,
            "taux_utilisation_pct": round(taux_utilisation, 2),
            "plages_libres": [asdict(p) for p in plages_libres],
        },
    }


def _formater_tableau(entetes: list[str], lignes: list[list[str]]) -> str:
    """Construit un tableau ASCII aligné avec séparateurs propres."""
    largeurs = [len(h) for h in entetes]
    for ligne in lignes:
        for i, cell in enumerate(ligne):
            largeurs[i] = max(largeurs[i], len(cell))

    def _ligne_sep(char: str = "-") -> str:
        return "+" + "+".join(char * (w + 2) for w in largeurs) + "+"

    def _ligne_val(valeurs: list[str]) -> str:
        cellules = [f" {val:<{largeurs[i]}} " for i, val in enumerate(valeurs)]
        return "|" + "|".join(cellules) + "|"

    sortie = [_ligne_sep("-"), _ligne_val(entetes), _ligne_sep("=")]
    for ligne in lignes:
        sortie.append(_ligne_val(ligne))
    sortie.append(_ligne_sep("-"))
    return "\n".join(sortie)


def formater_texte(resultat: dict[str, Any]) -> str:
    """Formate un résultat FLSM ou VLSM en texte structuré en français."""
    lignes_sortie: list[str] = []
    ri = resultat["reseau_initial"]

    if resultat["mode"] == "FLSM":
        params = resultat["parametres"]
        lignes_sortie.append(
            f"=== DÉCOUPAGE EN SOUS-RÉSEAUX À TAILLE ÉGALE (FLSM) : {ri['cidr']} ==="
        )
        lignes_sortie.append(
            f"Réseau de départ : {ri['cidr']} (masque {ri['masque']}, "
            f"{ri['adresses_totales']} adresses)"
        )
        if not params["est_puissance_de_2"]:
            lignes_sortie.append(
                f"[Information] {params['nb_sous_reseaux_demandes']} n'est pas une "
                f"puissance de 2 : {params['nb_sous_reseaux_crees']} sous-réseaux (2^"
                f"{params['bits_empruntes']}) seront créés et "
                f"{params['nb_sous_reseaux_inutilises']} resteront inutilisés."
            )
        lignes_sortie.append("")
        lignes_sortie.append(
            f"a) Masque : {resultat['a_masque']['decimal']} ({resultat['a_masque']['cidr']})"
        )
        lignes_sortie.append(
            f"b) {resultat['b_hotes']['utilisables_par_sous_reseau']} hôtes utilisables "
            f"par sous-réseau ({resultat['b_hotes']['formule']})"
        )
        lignes_sortie.append("c) Sous-réseaux générés :")

        entetes = [
            "#",
            "Réseau / CIDR",
            "Adresse réseau",
            "1re utilisable",
            "Dernière utilisable",
            "Broadcast",
            "Masque",
            "Statut",
        ]
        tableau_lignes = [
            [
                str(sr["index"]),
                sr["cidr"],
                sr["adresse_reseau"],
                sr["premiere_utilisable"],
                sr["derniere_utilisable"],
                sr["broadcast"],
                sr["masque"],
                sr["statut"],
            ]
            for sr in resultat["c_sous_reseaux"]
        ]
        lignes_sortie.append(_formater_tableau(entetes, tableau_lignes))

    else:
        passerelle_txt = "oui (+1 adresse/sous-réseau)" if resultat["passerelle_incluse"] else "non"
        lignes_sortie.append(
            f"=== DÉCOUPAGE EN SOUS-RÉSEAUX À TAILLES VARIABLES (VLSM) : {ri['cidr']} ==="
        )
        lignes_sortie.append(
            f"Réseau de départ : {ri['cidr']} (masque {ri['masque']}, "
            f"{ri['adresses_totales']} adresses) | Passerelle incluse : {passerelle_txt}"
        )
        lignes_sortie.append("")

        masques_resume = ", ".join(
            f"{m['nom']} : {m['masque']} ({m['cidr']})" for m in resultat["a_masques"]
        )
        lignes_sortie.append(f"a) Masque(s) : {masques_resume}")

        hotes_resume = ", ".join(
            f"{h['nom']} : {h['hotes_disponibles']} disp. "
            f"({h['effectif_avec_passerelle']} dem., {h['hotes_inutilises']} inut.)"
            for h in resultat["b_hotes"]
        )
        lignes_sortie.append(f"b) Hôtes : {hotes_resume}")
        lignes_sortie.append("c) Adresses réseau et plan d'adressage :")

        entetes = [
            "Nom",
            "Dem.",
            "Réseau / CIDR",
            "Masque",
            "1re utilisable",
            "Dernière utilisable",
            "Broadcast",
            "Hôtes disp.",
            "Inutilisés",
        ]
        tableau_lignes = [
            [
                sr["nom"],
                str(sr["effectif_avec_passerelle"]),
                sr["cidr"],
                sr["masque"],
                sr["premiere_utilisable"],
                sr["derniere_utilisable"],
                sr["broadcast"],
                str(sr["hotes_disponibles"]),
                str(sr["hotes_inutilises"]),
            ]
            for sr in resultat["c_sous_reseaux"]
        ]
        lignes_sortie.append(_formater_tableau(entetes, tableau_lignes))

    lignes_sortie.append("")
    lignes_sortie.append("Explication :")
    for etape in resultat["explication"]:
        lignes_sortie.append(f"  {etape}")

    lignes_sortie.append("")
    res = resultat["resume"]
    lignes_sortie.append("Résumé :")
    lignes_sortie.append(
        f"  Taux d'utilisation de l'espace d'adressage : "
        f"{res['adresses_allouees']}/{res['adresses_totales']} adresses "
        f"({res['taux_utilisation_pct']:.2f} %)."
    )
    if resultat["mode"] == "VLSM":
        plages = res["plages_libres"]
        if plages:
            plages_str = "; ".join(
                f"{p['debut']} - {p['fin']} ({p['nb_adresses']} adresses, "
                f"blocs {', '.join(p['blocs_cidr'])})"
                for p in plages
            )
            lignes_sortie.append(f"  Plage libre restante : {plages_str}.")
        else:
            lignes_sortie.append("  Plage libre restante : aucune (100 % alloué).")
    else:
        lignes_sortie.append(
            f"  Sous-réseaux utilisés : {res['sous_reseaux_utilises']}/{res['sous_reseaux_crees']} "
            f"| Adresses libres : {res['adresses_libres']}."
        )

    return "\n".join(lignes_sortie)


def formater_json(resultat: dict[str, Any]) -> str:
    """Sérialise le résultat complet au format JSON indenté."""
    return json.dumps(resultat, ensure_ascii=False, indent=2)


def formater_csv(resultat: dict[str, Any]) -> str:
    """Exporte les sous-réseaux calculés au format CSV (séparateur virgule)."""
    tampon = io.StringIO()
    if resultat["mode"] == "FLSM":
        champs = [
            "index",
            "cidr",
            "adresse_reseau",
            "masque",
            "prefixe",
            "premiere_utilisable",
            "derniere_utilisable",
            "broadcast",
            "hotes_utilisables",
            "taille_bloc",
            "statut",
        ]
    else:
        champs = [
            "ordre_origine",
            "ordre_allocation",
            "nom",
            "utilisateurs_demandes",
            "effectif_avec_passerelle",
            "cidr",
            "adresse_reseau",
            "masque",
            "prefixe",
            "premiere_utilisable",
            "derniere_utilisable",
            "broadcast",
            "hotes_disponibles",
            "hotes_inutilises",
            "taille_bloc",
        ]

    writer = csv.DictWriter(tampon, fieldnames=champs, extrasaction="ignore")
    writer.writeheader()
    for sr in resultat["c_sous_reseaux"]:
        writer.writerow(sr)
    return tampon.getvalue().rstrip("\r\n")


def construire_parseur() -> argparse.ArgumentParser:
    """Construit le parseur d'arguments en ligne de commande."""
    parser = argparse.ArgumentParser(
        description=(
            "Résout les exercices de découpage IPv4 en sous-réseaux "
            "de taille égale (FLSM) et de tailles variables (VLSM)."
        )
    )
    parser.add_argument(
        "-r",
        "--reseau",
        type=str,
        help="Réseau IPv4 en notation CIDR (ex. 192.168.10.0/24).",
    )
    groupe_mode = parser.add_mutually_exclusive_group()
    groupe_mode.add_argument(
        "-n",
        "--nombre",
        type=int,
        help="Mode 1 (taille égale) : nombre de sous-réseaux souhaité.",
    )
    groupe_mode.add_argument(
        "-H",
        "--hotes",
        type=int,
        help="Mode 1 (taille égale) : nombre minimum d'hôtes par sous-réseau.",
    )
    groupe_mode.add_argument(
        "-b",
        "--besoins",
        type=str,
        help=(
            "Mode 2 (VLSM) : besoins par sous-réseau séparés par des virgules "
            '(ex. "Comptabilité=50,RH=25,Direct=10,Liaison=2").'
        ),
    )
    parser.add_argument(
        "-g",
        "--passerelle",
        action="store_true",
        help="Mode 2 (VLSM) : ajoute 1 adresse pour la passerelle à chaque besoin.",
    )
    groupe_export = parser.add_mutually_exclusive_group()
    groupe_export.add_argument(
        "--json",
        action="store_true",
        help="Exporte le résultat au format JSON.",
    )
    groupe_export.add_argument(
        "--csv",
        action="store_true",
        help="Exporte le tableau des sous-réseaux au format CSV.",
    )
    return parser


def _demander_entier(invite: str, minimum: int = 1) -> int:
    """Lit un entier >= ``minimum`` depuis l'entrée standard en mode interactif."""
    while True:
        brut = input(invite).strip()
        try:
            valeur = int(brut)
            if valeur < minimum:
                print(f"Erreur : veuillez saisir un entier >= {minimum}.")
                continue
            return valeur
        except ValueError:
            print("Erreur : veuillez saisir un nombre entier valide.")


def _demander_reseau() -> str:
    """Demande et valide un réseau CIDR en mode interactif."""
    while True:
        cidr = input("Réseau IPv4 en notation CIDR (ex. 192.168.10.0/24) : ").strip()
        try:
            valider_reseau_cidr(cidr)
            return cidr
        except SubnettingError as exc:
            print(f"Erreur : {exc}")


def executer_mode_interactif() -> dict[str, Any]:
    """Lance le menu interactif en français lorsque les arguments sont absents."""
    print("=== Assistant de découpage en sous-réseaux IPv4 ===")
    print("1. Mode 1 - Découpage en taille égale (FLSM)")
    print("2. Mode 2 - Découpage à tailles variables (VLSM)")

    while True:
        choix_mode = input("Choisissez un mode (1 ou 2) : ").strip()
        if choix_mode in {"1", "2"}:
            break
        print("Choix invalide. Entrez 1 ou 2.")

    reseau = _demander_reseau()

    if choix_mode == "1":
        print("Critère de découpage :")
        print("  1. Par nombre de sous-réseaux souhaité")
        print("  2. Par nombre minimum d'hôtes par sous-réseau")
        while True:
            choix_critere = input("Votre choix (1 ou 2) : ").strip()
            if choix_critere in {"1", "2"}:
                break
            print("Choix invalide. Entrez 1 ou 2.")

        if choix_critere == "1":
            nb = _demander_entier("Nombre de sous-réseaux souhaité : ", minimum=1)
            return calculer_flsm(reseau, nb_sous_reseaux=nb)
        min_h = _demander_entier("Nombre minimum d'hôtes par sous-réseau : ", minimum=1)
        return calculer_flsm(reseau, min_hotes=min_h)

    rep_passerelle = input("Ajouter 1 adresse pour la passerelle à chaque besoin ? (o/N) : ").strip().lower()
    passerelle = rep_passerelle in {"o", "oui", "y", "yes"}
    nb_besoins = _demander_entier("Nombre de sous-réseaux à créer : ", minimum=1)
    besoins: list[BesoinVLSM] = []
    for idx in range(1, nb_besoins + 1):
        nom = input(f"  Nom du sous-réseau {idx} (Entrée pour 'Sous-réseau {idx}') : ").strip()
        if not nom:
            nom = f"Sous-réseau {idx}"
        utilisateurs = _demander_entier(f"  Nombre d'utilisateurs pour '{nom}' : ", minimum=1)
        besoins.append(BesoinVLSM(nom=nom, utilisateurs=utilisateurs, ordre_origine=idx))

    return calculer_vlsm(reseau, besoins, passerelle=passerelle)


def main(argv: Sequence[str] | None = None) -> int:
    """Point d'entrée principal du programme CLI et interactif."""
    parser = construire_parseur()
    args = parser.parse_args(argv)

    try:
        aucun_critere = (
            args.reseau is None
            and args.nombre is None
            and args.hotes is None
            and args.besoins is None
        )

        if aucun_critere:
            resultat = executer_mode_interactif()
        else:
            reseau = args.reseau if args.reseau is not None else _demander_reseau()
            if args.nombre is not None:
                resultat = calculer_flsm(reseau, nb_sous_reseaux=args.nombre)
            elif args.hotes is not None:
                resultat = calculer_flsm(reseau, min_hotes=args.hotes)
            elif args.besoins is not None:
                besoins = parser_besoins_vlsm(args.besoins)
                resultat = calculer_vlsm(reseau, besoins, passerelle=args.passerelle)
            else:
                # Si seul --reseau est fourni, basculer vers le choix interactif du critère
                print("Aucun critère (--nombre, --hotes ou --besoins) fourni.")
                print("1. Taille égale (nombre de sous-réseaux)")
                print("2. Taille égale (hôtes minimum)")
                print("3. VLSM (besoins par sous-réseau)")
                choix = input("Votre choix (1, 2 ou 3) : ").strip()
                if choix == "1":
                    nb = _demander_entier("Nombre de sous-réseaux souhaité : ", minimum=1)
                    resultat = calculer_flsm(reseau, nb_sous_reseaux=nb)
                elif choix == "2":
                    min_h = _demander_entier("Nombre minimum d'hôtes : ", minimum=1)
                    resultat = calculer_flsm(reseau, min_hotes=min_h)
                elif choix == "3":
                    nb_b = _demander_entier("Nombre de sous-réseaux : ", minimum=1)
                    besoins = []
                    for i in range(1, nb_b + 1):
                        nom = input(f"  Nom du sous-réseau {i} : ").strip() or f"Sous-réseau {i}"
                        u = _demander_entier(f"  Utilisateurs pour '{nom}' : ", minimum=1)
                        besoins.append(BesoinVLSM(nom=nom, utilisateurs=u, ordre_origine=i))
                    resultat = calculer_vlsm(reseau, besoins, passerelle=args.passerelle)
                else:
                    raise SubnettingError("Choix de mode invalide.")

        if args.json:
            print(formater_json(resultat))
        elif args.csv:
            print(formater_csv(resultat))
        else:
            print(formater_texte(resultat))
        return 0

    except SubnettingError as exc:
        print(f"Erreur : {exc}", file=sys.stderr)
        return 1
    except KeyboardInterrupt:
        print("\nOpération annulée par l'utilisateur.", file=sys.stderr)
        return 130


if __name__ == "__main__":
    raise SystemExit(main())
