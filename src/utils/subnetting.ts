export interface NetworkInfo {
  cidr: string;
  adresseReseau: string;
  masque: string;
  prefixe: number;
  adressesTotales: number;
  debutInt: number;
  finInt: number;
}

export interface FlsmSubnet {
  index: number;
  cidr: string;
  adresseReseau: string;
  masque: string;
  prefixe: number;
  premiereUtilisable: string;
  derniereUtilisable: string;
  broadcast: string;
  hotesUtilisables: number;
  tailleBloc: number;
  debutInt: number;
  finInt: number;
  statut: 'Utilisé' | 'Inutilisé';
}

export interface FlsmResult {
  mode: 'FLSM';
  critere: 'nb_sous_reseaux' | 'min_hotes';
  reseauInitial: NetworkInfo;
  parametres: {
    nbSousReseauxDemandes: number;
    nbSousReseauxCrees: number;
    nbSousReseauxInutilises: number;
    estPuissanceDe2: boolean;
    minHotesDemandes: number | null;
    bitsEmpruntes: number;
    bitsHotes: number;
    tailleBloc: number;
    pasIncrementation: {
      octetNumero: number;
      valeurOctetMasque: number;
      pas: number;
    };
  };
  aMasque: {
    decimal: string;
    cidr: string;
    prefixe: number;
  };
  bHotes: {
    utilisablesParSousReseau: number;
    formule: string;
  };
  cSousReseaux: FlsmSubnet[];
  explication: string[];
  resume: {
    sousReseauxUtilises: number;
    sousReseauxCrees: number;
    sousReseauxInutilises: number;
    adressesTotales: number;
    adressesAllouees: number;
    adressesLibres: number;
    tauxUtilisationPct: number;
  };
}

export interface VlsmRequirement {
  id: string;
  nom: string;
  utilisateurs: number;
  ordreOrigine: number;
}

export interface VlsmSubnet {
  ordreOrigine: number;
  ordreAllocation: number;
  nom: string;
  utilisateursDemandes: number;
  effectifAvecPasserelle: number;
  cidr: string;
  adresseReseau: string;
  masque: string;
  prefixe: number;
  premiereUtilisable: string;
  derniereUtilisable: string;
  broadcast: string;
  hotesDisponibles: number;
  hotesInutilises: number;
  tailleBloc: number;
  bitsHotes: number;
  debutInt: number;
  finInt: number;
}

export interface FreeRange {
  debut: string;
  fin: string;
  debutInt: number;
  finInt: number;
  nbAdresses: number;
  blocsCidr: string[];
}

export interface VlsmResult {
  mode: 'VLSM';
  passerelleIncluse: boolean;
  reseauInitial: NetworkInfo;
  aMasques: Array<{
    nom: string;
    masque: string;
    cidr: string;
    tailleBloc: number;
  }>;
  bHotes: Array<{
    nom: string;
    utilisateursDemandes: number;
    effectifAvecPasserelle: number;
    hotesDisponibles: number;
    hotesInutilises: number;
  }>;
  cSousReseaux: VlsmSubnet[];
  explication: string[];
  resume: {
    nbSousReseaux: number;
    adressesTotales: number;
    adressesAllouees: number;
    adressesLibres: number;
    tauxUtilisationPct: number;
    plagesLibres: FreeRange[];
  };
}

export type SubnettingResult = FlsmResult | VlsmResult;

export function intToIp(num: number): string {
  const u = num >>> 0;
  return [
    (u >>> 24) & 0xff,
    (u >>> 16) & 0xff,
    (u >>> 8) & 0xff,
    u & 0xff,
  ].join('.');
}

export function ipToInt(ip: string): number {
  const parts = ip.trim().split('.');
  if (parts.length !== 4) {
    throw new Error(`Adresse IPv4 invalide : '${ip}'.`);
  }
  let res = 0;
  for (const p of parts) {
    if (!/^\d+$/.test(p)) {
      throw new Error(`Octet IPv4 invalide dans '${ip}'.`);
    }
    const val = Number(p);
    if (val < 0 || val > 255) {
      throw new Error(`Octet hors limites [0-255] dans '${ip}'.`);
    }
    res = ((res << 8) | val) >>> 0;
  }
  return res >>> 0;
}

export function prefixToMaskInt(prefix: number): number {
  if (prefix === 0) return 0;
  return (0xffffffff << (32 - prefix)) >>> 0;
}

export function validateNetworkCidr(cidrInput: string): NetworkInfo {
  const raw = cidrInput.trim();
  const slashIdx = raw.indexOf('/');
  if (slashIdx === -1) {
    throw new Error(
      `Notation CIDR invalide : '${cidrInput}'. Le préfixe est obligatoire (exemple : 192.168.10.0/24).`
    );
  }

  const ipPart = raw.slice(0, slashIdx).trim();
  const prefixPart = raw.slice(slashIdx + 1).trim();

  if (!/^\d+$/.test(prefixPart)) {
    throw new Error(`Préfixe CIDR invalide dans '${cidrInput}'.`);
  }
  const prefix = Number(prefixPart);
  if (prefix < 0 || prefix > 32) {
    throw new Error(`Préfixe /${prefix} hors limites [0-32].`);
  }

  const ipInt = ipToInt(ipPart);
  const maskInt = prefixToMaskInt(prefix);
  const netInt = (ipInt & maskInt) >>> 0;

  if (ipInt !== netInt) {
    throw new Error(
      `Adresse réseau invalide : '${cidrInput}' contient des bits d'hôtes. Utilisez l'adresse réseau canonique '${intToIp(netInt)}/${prefix}'.`
    );
  }

  if (prefix > 30) {
    throw new Error(
      `Préfixe /${prefix} trop long : un réseau /${prefix} ne peut pas être découpé en sous-réseaux utilisables (maximum /30).`
    );
  }

  const total = Math.pow(2, 32 - prefix);
  return {
    cidr: `${intToIp(netInt)}/${prefix}`,
    adresseReseau: intToIp(netInt),
    masque: intToIp(maskInt),
    prefixe: prefix,
    adressesTotales: total,
    debutInt: netInt,
    finInt: netInt + total - 1,
  };
}

function computeIncrementStep(prefix: number, maskStr: string) {
  const octets = maskStr.split('.').map(Number);
  let octetIdx = Math.min(3, Math.floor(prefix / 8));
  if (prefix % 8 === 0 && prefix > 0) {
    octetIdx = Math.floor(prefix / 8) - 1;
  }
  const valeurOctetMasque = octets[octetIdx];
  return {
    octetNumero: octetIdx + 1,
    valeurOctetMasque,
    pas: 256 - valeurOctetMasque,
  };
}

export function calculateFlsm(
  cidrInput: string,
  options: { nbSousReseaux?: number; minHotes?: number }
): FlsmResult {
  const reseau = validateNetworkCidr(cidrInput);
  const { nbSousReseaux, minHotes } = options;

  let critere: 'nb_sous_reseaux' | 'min_hotes';
  let bitsEmpruntes = 0;
  let nouveauPrefixe = reseau.prefixe;
  let nbDemandes = 1;

  if (nbSousReseaux !== undefined) {
    if (!Number.isInteger(nbSousReseaux) || nbSousReseaux < 1) {
      throw new Error(`Le nombre de sous-réseaux doit être un entier >= 1.`);
    }
    critere = 'nb_sous_reseaux';
    bitsEmpruntes = nbSousReseaux === 1 ? 0 : Math.ceil(Math.log2(nbSousReseaux));
    nouveauPrefixe = reseau.prefixe + bitsEmpruntes;
    if (nouveauPrefixe > 30) {
      const maxSr = Math.pow(2, 30 - reseau.prefixe);
      throw new Error(
        `Impossible de créer ${nbSousReseaux} sous-réseaux dans ${reseau.cidr} : il faudrait emprunter ${bitsEmpruntes} bits, ce qui donne un préfixe /${nouveauPrefixe} (> /30). Maximum possible : ${maxSr} sous-réseaux (/30).`
      );
    }
    nbDemandes = nbSousReseaux;
  } else if (minHotes !== undefined) {
    if (!Number.isInteger(minHotes) || minHotes < 1) {
      throw new Error(`Le nombre minimum d'hôtes doit être un entier >= 1.`);
    }
    critere = 'min_hotes';
    const bitsHotesReq = Math.max(2, Math.ceil(Math.log2(minHotes + 2)));
    nouveauPrefixe = 32 - bitsHotesReq;
    if (nouveauPrefixe < reseau.prefixe) {
      const maxHosts = Math.pow(2, 32 - reseau.prefixe) - 2;
      throw new Error(
        `Le réseau ${reseau.cidr} ne contient pas assez d'adresses pour ${minHotes} hôtes par sous-réseau (capacité maximale : ${maxHosts} hôtes).`
      );
    }
    if (nouveauPrefixe > 30) {
      throw new Error(`Le préfixe calculé /${nouveauPrefixe} dépasse la limite /30.`);
    }
    bitsEmpruntes = nouveauPrefixe - reseau.prefixe;
    nbDemandes = Math.pow(2, bitsEmpruntes);
  } else {
    throw new Error('Spécifiez un nombre de sous-réseaux ou un nombre minimum d’hôtes.');
  }

  const nbCrees = Math.pow(2, bitsEmpruntes);
  const nbInutilises = nbCrees - nbDemandes;
  const estPuissanceDe2 = nbDemandes > 0 && (nbDemandes & (nbDemandes - 1)) === 0;
  const bitsHotes = 32 - nouveauPrefixe;
  const tailleBloc = Math.pow(2, bitsHotes);
  const hotesUtilisables = tailleBloc - 2;
  const masqueStr = intToIp(prefixToMaskInt(nouveauPrefixe));
  const pasIncrementation = computeIncrementStep(nouveauPrefixe, masqueStr);

  const cSousReseaux: FlsmSubnet[] = [];
  for (let i = 0; i < nbCrees; i++) {
    const startInt = reseau.debutInt + i * tailleBloc;
    const endInt = startInt + tailleBloc - 1;
    const netIp = intToIp(startInt);
    cSousReseaux.push({
      index: i + 1,
      cidr: `${netIp}/${nouveauPrefixe}`,
      adresseReseau: netIp,
      masque: masqueStr,
      prefixe: nouveauPrefixe,
      premiereUtilisable: intToIp(startInt + 1),
      derniereUtilisable: intToIp(endInt - 1),
      broadcast: intToIp(endInt),
      hotesUtilisables,
      tailleBloc,
      debutInt: startInt,
      finInt: endInt,
      statut: i + 1 <= nbDemandes ? 'Utilisé' : 'Inutilisé',
    });
  }

  const explication: string[] = [];
  if (critere === 'nb_sous_reseaux') {
    explication.push(
      `1. Bits à emprunter : pour obtenir au moins ${nbDemandes} sous-réseau(x), on calcule n = ceil(log2(${nbDemandes})) = ${bitsEmpruntes} bit(s) (car 2^${bitsEmpruntes} = ${nbCrees} >= ${nbDemandes}).`
    );
    explication.push(
      `2. Nouveau préfixe et masque : /${reseau.prefixe} + ${bitsEmpruntes} = /${nouveauPrefixe}, soit le masque ${masqueStr}.`
    );
  } else {
    explication.push(
      `1. Bits d'hôtes requis : pour héberger au moins ${minHotes} hôte(s), il faut 2^h - 2 >= ${minHotes}, donc h = ceil(log2(${minHotes} + 2)) = ${bitsHotes} bit(s) (2^${bitsHotes} - 2 = ${hotesUtilisables} hôtes).`
    );
    explication.push(
      `2. Nouveau préfixe et bits empruntés : 32 - ${bitsHotes} = /${nouveauPrefixe} (masque ${masqueStr}), soit ${bitsEmpruntes} bit(s) emprunté(s) au réseau /${reseau.prefixe} (${nbCrees} sous-réseaux égaux).`
    );
  }
  explication.push(
    `3. Hôtes utilisables par sous-réseau : h = 32 - ${nouveauPrefixe} = ${bitsHotes} bits d'hôtes, soit 2^${bitsHotes} - 2 = ${hotesUtilisables} adresses utilisables (hors adresse réseau et broadcast).`
  );
  explication.push(
    `4. Taille du bloc et pas d'incrémentation : chaque sous-réseau contient 2^${bitsHotes} = ${tailleBloc} adresses. Sur l'octet n°${pasIncrementation.octetNumero} (masque = ${pasIncrementation.valeurOctetMasque}), le pas vaut 256 - ${pasIncrementation.valeurOctetMasque} = ${pasIncrementation.pas}.`
  );
  if (!estPuissanceDe2) {
    explication.push(
      `5. Sous-réseaux excédentaires : ${nbDemandes} n'est pas une puissance de 2 ; 2^${bitsEmpruntes} = ${nbCrees} sous-réseaux seront créés, dont ${nbInutilises} resteront inutilisés.`
    );
  }

  const adressesAllouees = nbDemandes * tailleBloc;
  return {
    mode: 'FLSM',
    critere,
    reseauInitial: reseau,
    parametres: {
      nbSousReseauxDemandes: nbDemandes,
      nbSousReseauxCrees: nbCrees,
      nbSousReseauxInutilises: nbInutilises,
      estPuissanceDe2,
      minHotesDemandes: minHotes ?? null,
      bitsEmpruntes,
      bitsHotes,
      tailleBloc,
      pasIncrementation,
    },
    aMasque: {
      decimal: masqueStr,
      cidr: `/${nouveauPrefixe}`,
      prefixe: nouveauPrefixe,
    },
    bHotes: {
      utilisablesParSousReseau: hotesUtilisables,
      formule: `2^${bitsHotes} - 2 = ${hotesUtilisables}`,
    },
    cSousReseaux,
    explication,
    resume: {
      sousReseauxUtilises: nbDemandes,
      sousReseauxCrees: nbCrees,
      sousReseauxInutilises: nbInutilises,
      adressesTotales: reseau.adressesTotales,
      adressesAllouees,
      adressesLibres: reseau.adressesTotales - adressesAllouees,
      tauxUtilisationPct: Number(((adressesAllouees / reseau.adressesTotales) * 100).toFixed(2)),
    },
  };
}

function summarizeAddressRange(startInt: number, endInt: number): string[] {
  const result: string[] = [];
  let current = startInt;
  while (current <= endInt) {
    let maxBits = 0;
    while (maxBits < 32) {
      const size = Math.pow(2, maxBits + 1);
      if (current % size !== 0 || current + size - 1 > endInt) {
        break;
      }
      maxBits++;
    }
    const prefix = 32 - maxBits;
    result.push(`${intToIp(current)}/${prefix}`);
    current += Math.pow(2, maxBits);
  }
  return result;
}

export function calculateVlsm(
  cidrInput: string,
  besoins: VlsmRequirement[],
  passerelle = false
): VlsmResult {
  const reseau = validateNetworkCidr(cidrInput);

  if (besoins.length === 0) {
    throw new Error('Ajoutez au moins un sous-réseau en mode VLSM.');
  }

  let totalAdressesDemandees = 0;
  const prepared = besoins.map((b, idx) => {
    const nom = b.nom.trim() || `Sous-réseau ${idx + 1}`;
    if (!Number.isInteger(b.utilisateurs) || b.utilisateurs < 1) {
      throw new Error(
        `Besoin invalide pour '${nom}' (${b.utilisateurs}) : le nombre d'utilisateurs doit être un entier >= 1.`
      );
    }
    const effectif = b.utilisateurs + (passerelle ? 1 : 0);
    const bitsHotes = Math.max(2, Math.ceil(Math.log2(effectif + 2)));
    const prefixe = 32 - bitsHotes;
    if (prefixe > 30) {
      throw new Error(`Préfixe calculé /${prefixe} supérieur à /30 pour '${nom}'.`);
    }
    const tailleBloc = Math.pow(2, bitsHotes);
    totalAdressesDemandees += tailleBloc;
    return {
      besoin: { ...b, nom },
      effectif,
      bitsHotes,
      prefixe,
      tailleBloc,
    };
  });

  if (totalAdressesDemandees > reseau.adressesTotales) {
    const manque = totalAdressesDemandees - reseau.adressesTotales;
    throw new Error(
      `Capacité insuffisante dans le réseau ${reseau.cidr} : ${totalAdressesDemandees} adresses demandées au total pour ${reseau.adressesTotales} adresses disponibles (il manque ${manque} adresses).`
    );
  }

  const sorted = [...prepared].sort(
    (a, b) => b.tailleBloc - a.tailleBloc || a.besoin.ordreOrigine - b.besoin.ordreOrigine
  );

  let curseur = reseau.debutInt;
  const alloues: VlsmSubnet[] = [];
  const intervalles: Array<[number, number]> = [];
  const explication: string[] = [
    `Méthode VLSM : on trie d'abord les besoins par taille décroissante afin d'aligner chaque bloc sur une frontière multiple de sa taille sans fragmentation.`,
  ];

  sorted.forEach((item, idx) => {
    const ordreAllocation = idx + 1;
    if (curseur % item.tailleBloc !== 0) {
      curseur += item.tailleBloc - (curseur % item.tailleBloc);
    }
    const finBloc = curseur + item.tailleBloc - 1;
    if (finBloc > reseau.finInt) {
      const manque = finBloc - reseau.finInt;
      throw new Error(
        `Capacité insuffisante dans ${reseau.cidr} lors de l'allocation de '${item.besoin.nom}' (/${item.prefixe}, ${item.tailleBloc} adresses) : dépassement de ${manque} adresses.`
      );
    }

    const maskStr = intToIp(prefixToMaskInt(item.prefixe));
    const netIp = intToIp(curseur);
    const cidrStr = `${netIp}/${item.prefixe}`;
    const hotesDisponibles = item.tailleBloc - 2;
    const hotesInutilises = hotesDisponibles - item.effectif;

    alloues.push({
      ordreOrigine: item.besoin.ordreOrigine,
      ordreAllocation,
      nom: item.besoin.nom,
      utilisateursDemandes: item.besoin.utilisateurs,
      effectifAvecPasserelle: item.effectif,
      cidr: cidrStr,
      adresseReseau: netIp,
      masque: maskStr,
      prefixe: item.prefixe,
      premiereUtilisable: intToIp(curseur + 1),
      derniereUtilisable: intToIp(finBloc - 1),
      broadcast: intToIp(finBloc),
      hotesDisponibles,
      hotesInutilises,
      tailleBloc: item.tailleBloc,
      bitsHotes: item.bitsHotes,
      debutInt: curseur,
      finInt: finBloc,
    });
    intervalles.push([curseur, finBloc]);

    const detailPasserelle = passerelle
      ? `${item.besoin.utilisateurs} + 1 (passerelle) = ${item.effectif}`
      : `${item.effectif}`;
    explication.push(
      `${ordreAllocation}. ${item.besoin.nom} : ${detailPasserelle} utilisateur(s) + 2 (réseau & broadcast) = ${item.effectif + 2} -> 2^${item.bitsHotes} = ${item.tailleBloc} adresses -> /${item.prefixe} (${maskStr}), alloué en ${cidrStr} (${hotesDisponibles} hôtes disponibles, ${hotesInutilises} inutilisé(s)).`
    );

    curseur = finBloc + 1;
  });

  const ordered = [...alloues].sort((a, b) => a.ordreOrigine - b.ordreOrigine);

  const plagesLibres: FreeRange[] = [];
  let freeCursor = reseau.debutInt;
  for (const [start, end] of [...intervalles].sort((a, b) => a[0] - b[0])) {
    if (start > freeCursor) {
      plagesLibres.push({
        debut: intToIp(freeCursor),
        fin: intToIp(start - 1),
        debutInt: freeCursor,
        finInt: start - 1,
        nbAdresses: start - freeCursor,
        blocsCidr: summarizeAddressRange(freeCursor, start - 1),
      });
    }
    freeCursor = Math.max(freeCursor, end + 1);
  }
  if (freeCursor <= reseau.finInt) {
    plagesLibres.push({
      debut: intToIp(freeCursor),
      fin: intToIp(reseau.finInt),
      debutInt: freeCursor,
      finInt: reseau.finInt,
      nbAdresses: reseau.finInt - freeCursor + 1,
      blocsCidr: summarizeAddressRange(freeCursor, reseau.finInt),
    });
  }

  const adressesLibres = plagesLibres.reduce((sum, p) => sum + p.nbAdresses, 0);
  return {
    mode: 'VLSM',
    passerelleIncluse: passerelle,
    reseauInitial: reseau,
    aMasques: ordered.map((s) => ({
      nom: s.nom,
      masque: s.masque,
      cidr: `/${s.prefixe}`,
      tailleBloc: s.tailleBloc,
    })),
    bHotes: ordered.map((s) => ({
      nom: s.nom,
      utilisateursDemandes: s.utilisateursDemandes,
      effectifAvecPasserelle: s.effectifAvecPasserelle,
      hotesDisponibles: s.hotesDisponibles,
      hotesInutilises: s.hotesInutilises,
    })),
    cSousReseaux: ordered,
    explication,
    resume: {
      nbSousReseaux: ordered.length,
      adressesTotales: reseau.adressesTotales,
      adressesAllouees: totalAdressesDemandees,
      adressesLibres,
      tauxUtilisationPct: Number(
        ((totalAdressesDemandees / reseau.adressesTotales) * 100).toFixed(2)
      ),
      plagesLibres,
    },
  };
}

export function resultToCsv(result: SubnettingResult): string {
  if (result.mode === 'FLSM') {
    const headers = [
      'index',
      'cidr',
      'adresse_reseau',
      'masque',
      'prefixe',
      'premiere_utilisable',
      'derniere_utilisable',
      'broadcast',
      'hotes_utilisables',
      'taille_bloc',
      'statut',
    ];
    const rows = result.cSousReseaux.map((s) =>
      [
        s.index,
        s.cidr,
        s.adresseReseau,
        s.masque,
        s.prefixe,
        s.premiereUtilisable,
        s.derniereUtilisable,
        s.broadcast,
        s.hotesUtilisables,
        s.tailleBloc,
        s.statut,
      ].join(',')
    );
    return [headers.join(','), ...rows].join('\n');
  }

  const headers = [
    'ordre_origine',
    'ordre_allocation',
    'nom',
    'utilisateurs_demandes',
    'effectif_avec_passerelle',
    'cidr',
    'adresse_reseau',
    'masque',
    'prefixe',
    'premiere_utilisable',
    'derniere_utilisable',
    'broadcast',
    'hotes_disponibles',
    'hotes_inutilises',
    'taille_bloc',
  ];
  const rows = result.cSousReseaux.map((s) =>
    [
      s.ordreOrigine,
      s.ordreAllocation,
      `"${s.nom.replace(/"/g, '""')}"`,
      s.utilisateursDemandes,
      s.effectifAvecPasserelle,
      s.cidr,
      s.adresseReseau,
      s.masque,
      s.prefixe,
      s.premiereUtilisable,
      s.derniereUtilisable,
      s.broadcast,
      s.hotesDisponibles,
      s.hotesInutilises,
      s.tailleBloc,
    ].join(',')
  );
  return [headers.join(','), ...rows].join('\n');
}
