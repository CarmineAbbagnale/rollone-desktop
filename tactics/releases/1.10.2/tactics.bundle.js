/*TAC_CORE_BEGIN*/
var MRTAC_CORE=(function(){
"use strict";
const TAC_VERSION = 1;

/* ---------- RNG deterministico (mulberry32): una sola fonte di casualita' ---------- */
function tacRng(seed){
  let a = seed >>> 0;
  const f = function(){
    a = (a + 0x6D2B79F5) >>> 0;
    let t = a;
    t = Math.imul(t ^ t >>> 15, t | 1);
    t ^= t + Math.imul(t ^ t >>> 7, t | 61);
    return ((t ^ t >>> 14) >>> 0) / 4294967296;
  };
  f.get = () => a;                 // stato interno: si salva nel salvataggio per riprendere a meta' battaglia
  f.set = v => { a = v >>> 0; };
  return f;
}

/* ---------- Scala di potenza (regge fino a livello 1000) ---------- */
const tacP = L => Math.pow((Math.max(1, L) + 15) / 20, 0.7);          // P(5)=1
const tacC = S => Math.sqrt(10 * Math.max(1, S));                      // rendimenti decrescenti: C(10)=10

/* ---------- Elementi, famiglie, terreni, stati ---------- */
const TAC_ELEMENTS = ["fisico","fiamma","gelo","fulmine","marea","radice","morte","luce","ombra"];
/* affinita': 1.5 debolezza, 0.5 resistenza, 0 immune, -0.5 assorbe (cura meta' del danno) */
const TAC_FAMILY_AFFINITY = {
  "Umanoidi":   {},
  "Bestie":     {fiamma:1.5, radice:0.5},
  "Non Morti":  {luce:1.5, fiamma:1.5, morte:-0.5, ombra:0.5, gelo:0.5},
  "Demoni":     {luce:1.5, marea:1.5, fiamma:0, ombra:0.5},
  "Costrutti":  {fulmine:1.5, marea:0.5, morte:0, radice:0.5},
  "Elementali": {marea:1.5, gelo:1.5, fiamma:-0.5, fulmine:0.5},
  "Draghi":     {gelo:1.5, fiamma:0.5, fulmine:0.5}
};

/* costo = punti movimento per entrare; block = invalicabile; effetti letti dal motore */
const TAC_TERRAINS = {
  s:{id:"pietra",       name:"Pietra",         cost:1},
  g:{id:"erba",         name:"Erba",           cost:1},
  a:{id:"sabbia",       name:"Sabbia",         cost:2},
  r:{id:"rovine",       name:"Rovine",         cost:1, cover:"light"},
  f:{id:"bosco",        name:"Bosco",          cost:2, cover:"light", flammable:true},
  w:{id:"acqua_bassa",  name:"Acqua bassa",    cost:2, conductive:true, evaMod:-10},
  d:{id:"acqua_profonda",name:"Acqua profonda",cost:99, block:true, swim:true, conductive:true},
  p:{id:"palude",       name:"Palude",         cost:3, evaMod:-10, gas:true},
  i:{id:"ghiaccio",     name:"Ghiaccio",       cost:1, slide:1},
  b:{id:"brace",        name:"Brace",          cost:2, burn:0.04},          // 4% PF max a fine attivazione
  l:{id:"lava",         name:"Lava",           cost:99, block:true, burn:0.25},
  t:{id:"trappola",     name:"Trappola",       cost:1, trap:true},
  c:{id:"colonna",      name:"Colonna",        cost:99, block:true, cover:"full", solid:true},
  v:{id:"precipizio",    name:"Precipizio",     cost:99, block:true, void:true}
};

/* stati alterati: dur in attivazioni della VITTIMA; dot in % PF massimi */
const TAC_STATUS = {
  bruciatura:  {name:"Bruciatura",  dur:3, dot:0.05, cure:"acqua"},
  veleno:      {name:"Veleno",      dur:4, dot:0.04, cure:"antidoto"},
  sanguinamento:{name:"Sanguinamento",dur:3, dotOnMove:0.05, cure:"balsamo"},
  congelamento:{name:"Congelamento",dur:1, noAct:true, noMove:true, stun:true},
  paralisi:    {name:"Paralisi",    dur:2, failAct:0.5, stun:true},
  cecita:      {name:"Cecità",     dur:3, hit:-20},
  silenzio:    {name:"Silenzio",    dur:2, noMagic:true},
  paura:       {name:"Paura",       dur:2, noApproach:true},
  prono:       {name:"Prono",       dur:1, hit:-20, eva:-20, standUp:true},
  rallentato:  {name:"Rallentato",  dur:3, spd:-3},
  accelerato:  {name:"Accelerato",  dur:3, spd:3, good:true},
  debolezza:   {name:"Debolezza",   dur:3, atkMul:0.75},
  fragilita:   {name:"Fragilità",  dur:3, defMul:0.8},
  benedizione: {name:"Benedizione", dur:3, dmgAdd:0.15, healAdd:0.15, good:true},
  rigenerazione:{name:"Rigenerazione",dur:3, hot:0.05, good:true},
  immobile:    {name:"Immobilizzato",dur:1, noMove:true, stun:true},
  marchio:     {name:"Marchio",     dur:3, dmgTaken:0.2},
  provocato:   {name:"Provocato",   dur:2}
};
/* anti stun-lock: dopo congelamento/paralisi, immune agli stun per 2 attivazioni */
const TAC_STUN_IMMUNITY = 2;

/* ---------- Job di base (tappa 2): mappati sulle 6 classi esistenti ---------- */
const TAC_CLASS_TO_JOB = {Fighter:"guerriero", Wizard:"mago", Rogue:"ladro", Cleric:"chierico", Ranger:"ranger", Barbarian:"barbaro", Bard:"bardo", Druid:"druido", Monk:"monaco", Sorcerer:"stregone", Warlock:"warlock", Artificer:"artificiere"};
const TAC_JOBS = {
  guerriero:{name:"Guerriero", from:"Fighter",   role:"Prima linea/offensivo", res:"pt", mov:4,jmp:2,spd:0,  hp:1.15,atk:1.00,mat:0.55,def:1.15,rsd:0.85, weapons:["spada","ascia","lancia"],  armor:["media","pesante"]},
  mago:     {name:"Mago",      from:"Wizard",    role:"Danni magici",   res:"pm", mov:4,jmp:2,spd:0,  hp:0.80,atk:0.55,mat:1.10,def:0.80,rsd:1.20, weapons:["bastone","pugnale"],       armor:["stoffa"]},
  ladro:    {name:"Ladro",     from:"Rogue",     role:"Mobilità/critici",res:"pt",mov:5,jmp:3,spd:2, hp:0.90,atk:1.00,mat:0.60,def:0.90,rsd:0.90, weapons:["pugnale","arco","spada"],  armor:["leggera"]},
  chierico: {name:"Chierico",  from:"Cleric",    role:"Cura/protezione",res:"pm", mov:4,jmp:2,spd:0,  hp:1.05,atk:0.80,mat:1.00,def:0.95,rsd:1.15, weapons:["mazza","bastone"],         armor:["leggera","media"]},
  ranger:   {name:"Ranger",    from:"Ranger",    role:"Distanza/controllo",res:"pt",mov:5,jmp:3,spd:1, hp:0.95,atk:1.00,mat:0.70,def:0.95,rsd:0.95, weapons:["arco","lancia","spada"],   armor:["leggera","media"]},
  barbaro:  {name:"Barbaro",   from:"Barbarian", role:"Danni/resistenza",res:"pt",mov:4,jmp:2,spd:0,  hp:1.25,atk:1.10,mat:0.45,def:1.00,rsd:0.80, weapons:["ascia","martello"],        armor:["media","pesante"]}
};

/* ---------- Abilita' (5 per job + 1 reazione + 1 passiva). apCost = PA per padroneggiarla ----------
   range: {k:"mischia"|"bersaglio"|"linea"|"arco"|"se", min,max, v:portata verticale}
   area : {k:"singolo"|"cerchio"|"croce"|"cono"|"linea", r}
   pow  : moltiplicatore sul valore ATK (o MAT) dell'attaccante
   fam  : "fis"|"mag"|"dist"|"cura"|"supp" ; cost:{pt,pm} */
function S(id,job,name,ap,fam,cost,range,area,pow,extra,desc){
  return Object.assign({id,job,name,ap,fam,cost,range,area,pow,desc,elem:"fisico"}, extra||{});
}
const R=(k,min,max,v)=>({k,min,max,v}), A=(k,r)=>({k,r:r||0});
const TAC_SKILLS = [
 /* Guerriero */
 S("fendente","guerriero","Fendente",30,"fis",{pt:0},R("mischia",1,1,2),A("singolo"),1.1,{},"Colpo di spada al 120%."),
 S("scudo_acciaio","guerriero","Scudo d'Acciaio",30,"supp",{pt:2},R("se",0,0,0),A("singolo"),0,{buff:{def:0.3,dur:2}},"+30% difesa per 2 attivazioni."),
 S("affondo","guerriero","Affondo",60,"fis",{pt:2},R("linea",1,2,2),A("linea",2),1.15,{push:1},"Colpisce in linea fino a 2 celle e spinge di 1."),
 S("provocazione","guerriero","Provocazione",60,"supp",{pt:2},R("bersaglio",1,3,2),A("singolo"),0,{taunt:2},"Il nemico deve attaccarti per 2 attivazioni."),
 S("spezzaguardia","guerriero","Spezzaguardia",100,"fis",{pt:3},R("mischia",1,1,2),A("singolo"),1.0,{status:{id:"fragilita",chance:90}},"Danno 100% e Fragilità."),
 /* Mago */
 S("dardo_arcano","mago","Dardo Arcano",30,"mag",{pm:3},R("bersaglio",1,5,4),A("singolo"),1.2,{elem:"ombra",never_miss:true},"Dardo che non manca mai."),
 S("fiamma","mago","Fiamma",30,"mag",{pm:4},R("bersaglio",1,4,4),A("cerchio",1),1.1,{elem:"fiamma",status:{id:"bruciatura",chance:30}},"Esplosione di fuoco, raggio 1."),
 S("gelo","mago","Gelo",60,"mag",{pm:4},R("bersaglio",1,4,4),A("singolo"),1.1,{elem:"gelo",status:{id:"rallentato",chance:60}},"Lancia di ghiaccio, Rallenta."),
 S("scossa","mago","Scossa",60,"mag",{pm:5},R("bersaglio",1,4,4),A("croce",2),1.15,{elem:"fulmine",conductive_bonus:0.25},"Fulmine a croce; +25% su bersagli in acqua."),
 S("barriera","mago","Barriera",100,"supp",{pm:6},R("bersaglio",0,3,3),A("singolo"),0,{buff:{shield:0.25,dur:3}},"Assorbe danni pari al 25% dei PF massimi."),
 /* Ladro */
 S("pugnalata","ladro","Pugnalata",30,"fis",{pt:0},R("mischia",1,1,2),A("singolo"),1.2,{backBonus:0.15},"130%; +15% se alle spalle."),
 S("passo_ombra","ladro","Passo Ombra",30,"supp",{pt:2},R("bersaglio",1,3,3),A("singolo"),0,{teleport:true},"Ti sposti in una cella libera entro 3."),
 S("taglio_preciso","ladro","Taglio Preciso",60,"fis",{pt:2},R("mischia",1,1,2),A("singolo"),1.15,{critAdd:25},"+25% probabilità di critico."),
 S("veleno_lama","ladro","Lama Avvelenata",60,"fis",{pt:3},R("mischia",1,1,2),A("singolo"),0.8,{status:{id:"veleno",chance:80}},"80% di Veleno."),
 S("ritirata","ladro","Ritirata",100,"supp",{pt:3},R("bersaglio",1,3,3),A("singolo"),0,{retreat:3},"Arretri fino a 3 celle, lontano dai nemici, senza reazioni."),
 /* Chierico */
 S("luce_curativa","chierico","Luce Curativa",30,"cura",{pm:4},R("bersaglio",0,4,4),A("singolo"),1.0,{elem:"luce"},"Cura un alleato."),
 S("benedizione","chierico","Benedizione",30,"supp",{pm:4},R("bersaglio",0,3,3),A("cerchio",1),0,{status:{id:"benedizione",chance:100}},"Benedizione ad area raggio 1."),
 S("scudo_sacro","chierico","Scudo Sacro",60,"supp",{pm:5},R("bersaglio",0,3,3),A("singolo"),0,{buff:{def:0.25,rsd:0.25,dur:3}},"+25% difesa e resistenza."),
 S("celerita","chierico","Celerità",80,"supp",{pm:5},R("bersaglio",0,3,3),A("singolo"),0,{status:{id:"accelerato",chance:100}},"Accelera un alleato: +3 velocità per 3 attivazioni."),
 S("luce_purificatrice","chierico","Luce Purificatrice",60,"mag",{pm:5},R("bersaglio",1,3,3),A("cerchio",1),0.9,{elem:"luce",cleanse:true},"Danno sacro, rimuove stati negativi agli alleati nell'area."),
 S("rinascita","chierico","Rinascita",100,"cura",{pm:10},R("bersaglio",1,3,3),A("singolo"),0,{revive:0.25},"Rianima un KO con il 25% dei PF."),
 /* Ranger */
 S("freccia_precisa","ranger","Freccia Precisa",30,"dist",{pt:0},R("arco",2,6,5),A("singolo"),1.05,{},"Tiro da 2 a 6 celle."),
 S("trappola","ranger","Trappola",30,"supp",{pt:3},R("bersaglio",1,3,2),A("singolo"),0,{placeTrap:true},"Posa una trappola che immobilizza (1 attivazione)."),
 S("passo_lesto","ranger","Passo Lesto",70,"supp",{pt:3},R("se",0,0,0),A("singolo"),0,{status:{id:"accelerato",chance:100}},"Ti accelera: +3 velocità per 3 attivazioni."),
 S("raffica","ranger","Raffica",60,"dist",{pt:3},R("arco",2,4,5),A("singolo"),0.5,{hits:3},"Tre frecce al 55%."),
 S("marchio","ranger","Marchio",60,"supp",{pt:2},R("arco",1,6,5),A("singolo"),0,{mark:{dmgTaken:0.2,dur:3}},"Il bersaglio subisce +20% danni per 3 attivazioni."),
 S("freccia_esplosiva","ranger","Freccia Esplosiva",100,"dist",{pt:5},R("arco",2,5,5),A("cerchio",1),0.9,{elem:"fiamma"},"Freccia che esplode, raggio 1."),
 /* Barbaro */
 S("ira","barbaro","Ira",30,"supp",{pt:2},R("se",0,0,0),A("singolo"),0,{buff:{atk:0.25,def:-0.15,dur:3}},"+25% attacco, -15% difesa per 3 attivazioni."),
 S("frantumaossa","barbaro","Frantumaossa",30,"fis",{pt:2},R("mischia",1,1,2),A("singolo"),1.35,{},"Colpo al 140%."),
 S("balzo_brutale","barbaro","Balzo Brutale",60,"fis",{pt:3},R("bersaglio",2,3,3),A("singolo"),1.3,{leapTo:true},"Salti accanto al bersaglio e colpisci al 120%."),
 S("ruggito","barbaro","Ruggito",60,"supp",{pt:3},R("bersaglio",1,2,2),A("cerchio",1),0,{status:{id:"paura",chance:70}},"Paura ad area raggio 1."),
 S("terremoto","barbaro","Terremoto",100,"fis",{pt:6},R("se",0,0,0),A("cerchio",2),0.9,{ignoreFacing:true,status:{id:"prono",chance:40}},"Colpisce tutti entro 2 celle, 40% Prono."),
 /* --- 1.148.4: cinque azioni in più per mestiere --- */
 S("colpo_scudo","guerriero","Colpo di Scudo",130,"fis",{pt:3},R("mischia",1,1,2),A("singolo"),0.9,{status:{id:"debolezza",chance:70}},"Percossa con lo scudo, indebolisce."),
 S("carica","guerriero","Carica",140,"fis",{pt:4},R("bersaglio",2,4,3),A("singolo"),1.25,{leapTo:true},"Ti lanci sul nemico e colpisci."),
 S("ordine_tattico","guerriero","Ordine Tattico",130,"supp",{pt:3},R("bersaglio",0,3,3),A("singolo"),0,{buff:{atk:0.25,dur:3}},"+25% attacco a un alleato per 3 attivazioni."),
 S("ciclone","guerriero","Ciclone",160,"fis",{pt:5},R("se",0,0,0),A("cerchio",1),0.85,{ignoreFacing:true},"Colpisce tutti intorno a te."),
 S("colpo_decisivo","guerriero","Colpo Decisivo",190,"fis",{pt:6},R("mischia",1,1,2),A("singolo"),1.7,{critAdd:20},"Colpo potentissimo con più probabilità di critico."),
 S("palla_fuoco","mago","Palla di Fuoco",140,"mag",{pm:7},R("bersaglio",2,5,4),A("cerchio",2),1.2,{elem:"fiamma",status:{id:"bruciatura",chance:40}},"Grande esplosione di fuoco, raggio 2."),
 S("catena_fulmini","mago","Catena di Fulmini",150,"mag",{pm:6},R("bersaglio",1,4,4),A("croce",3),1.2,{elem:"fulmine",conductive_bonus:0.25},"Fulmine a croce esteso."),
 S("silenzio_arcano","mago","Silenzio Arcano",130,"supp",{pm:4},R("bersaglio",1,4,4),A("singolo"),0,{status:{id:"silenzio",chance:80},hostile:true},"Impedisce al bersaglio di lanciare magie."),
 S("accecare","mago","Accecare",130,"supp",{pm:4},R("bersaglio",1,4,4),A("singolo"),0,{status:{id:"cecita",chance:75},hostile:true},"Acceca il bersaglio."),
 S("meteora","mago","Meteora",200,"mag",{pm:10},R("bersaglio",3,5,4),A("cerchio",2),1.6,{elem:"fiamma"},"Una roccia infuocata cade dal cielo."),
 S("sgambetto","ladro","Sgambetto",130,"fis",{pt:2},R("mischia",1,1,2),A("singolo"),1.0,{status:{id:"prono",chance:45}},"Fa cadere il bersaglio."),
 S("doppia_lama","ladro","Doppia Lama",140,"fis",{pt:3},R("mischia",1,1,2),A("singolo"),0.7,{hits:2},"Due fendenti rapidi."),
 S("tiro_furtivo","ladro","Tiro Furtivo",140,"dist",{pt:3},R("arco",2,5,5),A("singolo"),1.1,{critAdd:20,req:"arco"},"Tiro ad alto rischio di critico."),
 S("bomba_fumo","ladro","Bomba Fumogena",140,"supp",{pt:3},R("bersaglio",1,3,3),A("cerchio",1),0,{status:{id:"cecita",chance:70},hostile:true},"Nube che acceca chi vi sta dentro."),
 S("colpo_mortale","ladro","Colpo Mortale",190,"fis",{pt:5},R("mischia",1,1,2),A("singolo"),1.3,{backBonus:0.5,critAdd:30},"Devastante alle spalle."),
 S("cura_maggiore","chierico","Cura Maggiore",140,"cura",{pm:8},R("bersaglio",0,4,4),A("singolo"),1.8,{elem:"luce"},"Cura potente a un alleato."),
 S("preghiera_gruppo","chierico","Preghiera di Gruppo",150,"cura",{pm:9},R("bersaglio",0,3,3),A("cerchio",1),0.9,{elem:"luce"},"Cura tutti gli alleati nell'area."),
 S("martello_sacro","chierico","Martello Sacro",130,"mag",{pm:5},R("bersaglio",1,3,3),A("singolo"),1.3,{elem:"luce"},"Colpo di luce sul bersaglio."),
 S("anatema","chierico","Anatema",130,"supp",{pm:4},R("bersaglio",1,4,4),A("singolo"),0,{status:{id:"debolezza",chance:80},hostile:true},"Indebolisce il nemico."),
 S("giudizio_divino","chierico","Giudizio Divino",190,"mag",{pm:9},R("bersaglio",2,4,4),A("cerchio",1),1.4,{elem:"luce"},"La luce colpisce un gruppo di nemici."),
 S("tiro_gamba","ranger","Tiro alle Gambe",130,"dist",{pt:3},R("arco",2,5,5),A("singolo"),0.9,{status:{id:"rallentato",chance:80},req:"arco"},"Rallenta il bersaglio."),
 S("pioggia_frecce","ranger","Pioggia di Frecce",150,"dist",{pt:5},R("arco",3,5,5),A("cerchio",2),0.8,{req:"arco"},"Frecce su un'area ampia."),
 S("freccia_veleno","ranger","Freccia Avvelenata",130,"dist",{pt:3},R("arco",2,5,5),A("singolo"),0.8,{status:{id:"veleno",chance:80},req:"arco"},"Veleno sul bersaglio."),
 S("rete","ranger","Rete",140,"supp",{pt:3},R("bersaglio",1,4,3),A("singolo"),0,{status:{id:"immobile",chance:70},hostile:true},"Immobilizza il bersaglio."),
 S("tiro_perfetto","ranger","Tiro Perfetto",190,"dist",{pt:6},R("arco",2,6,5),A("singolo"),1.7,{critAdd:25,req:"arco"},"Un solo tiro, mirato al punto debole."),
 S("colpo_furioso","barbaro","Colpo Furioso",130,"fis",{pt:3},R("mischia",1,1,2),A("singolo"),1.5,{},"Colpo violento al 150%."),
 S("urlo_lacerante","barbaro","Urlo Lacerante",140,"supp",{pt:3},R("bersaglio",1,3,2),A("cerchio",1),0,{status:{id:"debolezza",chance:70},hostile:true},"Indebolisce i nemici vicini."),
 S("scure_rotante","barbaro","Scure Rotante",150,"fis",{pt:5},R("se",0,0,0),A("cerchio",1),1.1,{ignoreFacing:true},"Giro d'ascia su tutti i lati."),
 S("carica_selvaggia","barbaro","Carica Selvaggia",140,"fis",{pt:4},R("bersaglio",2,4,3),A("singolo"),1.3,{leapTo:true,status:{id:"prono",chance:30}},"Salti sul nemico e puoi atterrarlo."),
 S("furia_cieca","barbaro","Furia Cieca",190,"fis",{pt:6},R("mischia",1,1,2),A("singolo"),1.9,{status:{id:"sanguinamento",chance:70}},"Colpo brutale che lacera.")
];
/* reazioni (1 PT, una per attivazione nemica) e passive */
const TAC_REACTIONS = [
  {id:"contrattacco",job:"guerriero",name:"Contrattacco",ap:100,chance:35,pow:0.65,desc:"35% di rispondere a un colpo in mischia al 65%."},
  {id:"scudo_magico",job:"mago",name:"Scudo Magico",ap:100,chance:25,magReduce:0.3,desc:"25%: -30% danno magico subito."},
  {id:"schivata",job:"ladro",name:"Schivata",ap:100,chance:30,dodge:true,desc:"30% di evitare del tutto un colpo fisico."},
  {id:"intercessione",job:"chierico",name:"Intercessione",ap:100,chance:25,heal:0.1,desc:"25%: curi un alleato colpito del 10% PF."},
  {id:"mira_reattiva",job:"ranger",name:"Mira Reattiva",ap:100,chance:30,pow:0.65,range:true,desc:"30% di rispondere con un tiro."},
  {id:"furia_reattiva",job:"barbaro",name:"Furia Reattiva",ap:100,chance:100,atkBuff:0.2,desc:"Sotto il 30% PF: +20% attacco fino a fine battaglia."},
  {id:"parata",job:"guerriero",name:"Parata",ap:130,chance:35,dodge:true,desc:"35% di parare un colpo fisico."},
  {id:"muro_scudi",job:"guerriero",name:"Muro di Scudi",ap:150,chance:30,magReduce:0.4,desc:"30%: -40% danno magico subito."},
  {id:"contrincantesimo",job:"mago",name:"Controincantesimo",ap:140,chance:20,magReduce:0.5,desc:"20%: -50% danno magico subito."},
  {id:"passo_etereo",job:"mago",name:"Passo Etereo",ap:140,chance:25,dodge:true,desc:"25% di evitare un colpo fisico."},
  {id:"riflessi_felini",job:"ladro",name:"Riflessi Felini",ap:150,chance:40,dodge:true,desc:"40% di evitare un colpo fisico."},
  {id:"controffensiva",job:"ladro",name:"Controffensiva",ap:140,chance:30,pow:0.8,desc:"30% di rispondere in mischia all'80%."},
  {id:"egida",job:"chierico",name:"Egida",ap:130,chance:30,magReduce:0.35,desc:"30%: -35% danno magico subito."},
  {id:"parata_sacra",job:"chierico",name:"Parata Sacra",ap:130,chance:25,dodge:true,desc:"25% di parare un colpo fisico."},
  {id:"tiro_risposta",job:"ranger",name:"Tiro di Risposta",ap:140,chance:35,pow:0.9,range:true,desc:"35% di rispondere con un tiro al 90%."},
  {id:"salto_indietro",job:"ranger",name:"Salto Indietro",ap:130,chance:30,dodge:true,desc:"30% di evitare un colpo fisico."},
  {id:"pelle_dura",job:"barbaro",name:"Pelle Dura",ap:130,chance:35,magReduce:0.3,desc:"35%: -30% danno magico subito."},
  {id:"rappresaglia",job:"barbaro",name:"Rappresaglia",ap:150,chance:40,pow:0.85,desc:"40% di rispondere in mischia all'85%."}
];
const TAC_PASSIVES = [
  {id:"disciplina",job:"guerriero",name:"Disciplina",ap:60,def:0.10,desc:"+10% difesa."},
  {id:"concentrazione",job:"mago",name:"Concentrazione",ap:60,mat:0.10,desc:"+10% potenza magica."},
  {id:"opportunista",job:"ladro",name:"Opportunista",ap:60,flankCrit:15,desc:"+15% critico su fianco e spalle."},
  {id:"fede",job:"chierico",name:"Fede",ap:60,heal:0.10,desc:"+10% cure."},
  {id:"occhio_cacciatore",job:"ranger",name:"Occhio del Cacciatore",ap:100,range:1,desc:"+1 portata agli attacchi a distanza."},
  {id:"sangue_selvaggio",job:"barbaro",name:"Sangue Selvaggio",ap:60,lowHpDef:0.15,desc:"+15% difesa fisica sotto metà PF."},
  {id:"tempra",job:"guerriero",name:"Tempra",ap:120,gen:true,mulDef:0.08,mulRsd:0.08,desc:"+8% difesa e resistenza."},
  {id:"maestria_armi",job:"guerriero",name:"Maestria d'Armi",ap:140,gen:true,mulAtk:0.10,hit:5,desc:"+10% attacco, +5% precisione."},
  {id:"mente_lucida",job:"mago",name:"Mente Lucida",ap:120,gen:true,mulMat:0.08,mulRsd:0.10,desc:"+8% potenza magica, +10% resistenza."},
  {id:"studioso",job:"mago",name:"Studioso",ap:160,gen:true,mulMat:0.12,desc:"+12% potenza magica."},
  {id:"passo_leggero",job:"ladro",name:"Passo Leggero",ap:120,gen:true,eva:10,desc:"+10% elusione."},
  {id:"colpi_mirati",job:"ladro",name:"Colpi Mirati",ap:140,gen:true,critAdd:10,hit:5,desc:"+10% critico, +5% precisione."},
  {id:"mani_gentili",job:"chierico",name:"Mani Gentili",ap:120,gen:true,healAdd:0.15,desc:"+15% cure."},
  {id:"aura_protettiva",job:"chierico",name:"Aura Protettiva",ap:140,gen:true,mulRsd:0.12,mulDef:0.06,desc:"+12% resistenza, +6% difesa."},
  {id:"occhio_acuto",job:"ranger",name:"Occhio Acuto",ap:120,gen:true,hit:10,desc:"+10% precisione."},
  {id:"passo_silvano",job:"ranger",name:"Passo Silvano",ap:140,gen:true,eva:8,hit:4,desc:"+8% elusione, +4% precisione."},
  {id:"pelle_orso",job:"barbaro",name:"Pelle d'Orso",ap:120,gen:true,mulDef:0.10,below:0.5,desc:"+10% difesa sotto metà PF."},
  {id:"ira_interiore",job:"barbaro",name:"Ira Interiore",ap:140,gen:true,mulAtk:0.12,below:0.5,desc:"+12% attacco sotto metà PF."}
];
var TAC_JOB_KIND_ADV,TAC_PROFILE_ADV;
/* ---------- 1.172.0: mestieri avanzati (si sbloccano con due mestieri base a livello 3) ---------- */
Object.assign(TAC_JOBS,{
  paladino:{name:"Paladino",from:"Fighter",adv:["guerriero","chierico"],role:"Prima linea/cura",res:"pt",mov:4,jmp:2,spd:0,hp:1.25,atk:0.95,mat:0.85,def:1.25,rsd:1.15,weapons:["spada","mazza","lancia"],armor:["media","pesante"]},
  duellante:{name:"Duellante",from:"Fighter",adv:["guerriero","ladro"],role:"Mischia/mobilità",res:"pt",mov:5,jmp:3,spd:2,hp:1.0,atk:1.15,mat:0.5,def:1.0,rsd:0.95,weapons:["spada","pugnale","lancia"],armor:["leggera","media"]},
  arcimago:{name:"Arcimago",from:"Wizard",adv:["mago","chierico"],role:"Magia superiore",res:"pm",mov:4,jmp:2,spd:0,hp:0.9,atk:0.5,mat:1.3,def:0.85,rsd:1.35,weapons:["bastone"],armor:["stoffa"]},
  assassino:{name:"Assassino",from:"Rogue",adv:["ladro","ranger"],role:"Colpi letali",res:"pt",mov:5,jmp:4,spd:3,hp:0.9,atk:1.2,mat:0.55,def:0.85,rsd:0.9,weapons:["pugnale","arco"],armor:["leggera"]},
  custode:{name:"Custode della Foresta",from:"Ranger",adv:["ranger","barbaro"],role:"Distanza/natura",res:"pt",mov:5,jmp:3,spd:1,hp:1.05,atk:1.1,mat:0.7,def:1.0,rsd:1.0,weapons:["arco","lancia","ascia"],armor:["leggera","media"]},
  signoreguerra:{name:"Signore della Guerra",from:"Barbarian",adv:["barbaro","guerriero"],role:"Danni di massa",res:"pt",mov:4,jmp:2,spd:0,hp:1.35,atk:1.2,mat:0.4,def:1.1,rsd:0.9,weapons:["ascia","martello","spada"],armor:["media","pesante"]}
});
TAC_JOB_KIND_ADV=Object.assign({},{paladino:["melee",1,1],duellante:["melee",1,1],arcimago:["magic",1,4],assassino:["melee",1,1],custode:["ranged",2,5],signoreguerra:["melee",1,1]});
TAC_PROFILE_ADV=Object.assign({},{paladino:"supporto",duellante:"aggressivo",arcimago:"cacciatore",assassino:"cacciatore",custode:"cacciatore",signoreguerra:"aggressivo"});
TAC_SKILLS.push(
 S("castigo","paladino","Castigo",160,"mag",{pm:4},R("mischia",1,1,2),A("singolo"),1.3,{elem:"luce"},"Colpo di spada consacrato."),
 S("mano_guaritrice","paladino","Mano Guaritrice",170,"cura",{pm:5},R("bersaglio",0,1,2),A("singolo"),1.4,{elem:"luce"},"Imponi le mani: cura un alleato adiacente."),
 S("baluardo_sacro","paladino","Baluardo Sacro",190,"supp",{pt:3},R("bersaglio",0,2,2),A("cerchio",1),0,{buff:{def:0.3,rsd:0.3,dur:2}},"+30% difesa e resistenza a te e agli alleati vicini."),
 S("giuramento","paladino","Giuramento",200,"supp",{pt:3},R("bersaglio",1,3,2),A("singolo"),0,{taunt:2,buff:{def:0.2,dur:2}},"Costringi il nemico ad attaccarti e ti rafforzi."),
 S("vendetta_divina","paladino","Vendetta Divina",240,"fis",{pt:6},R("mischia",1,1,2),A("singolo"),1.8,{elem:"luce",status:{id:"debolezza",chance:70}},"Colpo devastante che indebolisce."),
 S("stoccata","duellante","Stoccata",160,"fis",{pt:2},R("linea",1,2,2),A("linea",2),1.25,{critAdd:15},"Affondo in linea con +15% critico."),
 S("parata_risposta","duellante","Parata e Risposta",170,"fis",{pt:3},R("mischia",1,1,2),A("singolo"),1.1,{buff:{def:0.2,dur:1}},"Colpisci e alzi la guardia."),
 S("danza_lame","duellante","Danza di Lame",190,"fis",{pt:4},R("mischia",1,1,2),A("singolo"),0.65,{hits:3},"Tre fendenti rapidi."),
 S("finta","duellante","Finta",180,"supp",{pt:3},R("mischia",1,1,2),A("singolo"),0.6,{status:{id:"fragilita",chance:85}},"Apri la guardia: bersaglio fragile."),
 S("colpo_duello","duellante","Colpo del Duello",240,"fis",{pt:6},R("mischia",1,1,2),A("singolo"),1.9,{critAdd:30},"Un solo colpo, preciso e mortale."),
 S("tempesta_arcana","arcimago","Tempesta Arcana",170,"mag",{pm:8},R("bersaglio",2,5,4),A("cerchio",2),1.2,{elem:"fulmine",conductive_bonus:0.25},"Una tempesta di fulmini su un'area."),
 S("lancia_gelida","arcimago","Lancia Gelida",170,"mag",{pm:7},R("bersaglio",1,5,4),A("linea",3),1.25,{elem:"gelo",status:{id:"rallentato",chance:70}},"Lancia di ghiaccio in linea."),
 S("muro_fiamme","arcimago","Muro di Fiamme",190,"mag",{pm:8},R("bersaglio",2,4,4),A("croce",2),1.1,{elem:"fiamma",status:{id:"bruciatura",chance:80}},"Fiamme a croce che bruciano."),
 S("sigillo_silenzio","arcimago","Sigillo del Silenzio",180,"supp",{pm:6},R("bersaglio",1,4,4),A("cerchio",1),0,{status:{id:"silenzio",chance:80},hostile:true},"Zittisce i nemici vicini."),
 S("cataclisma","arcimago","Cataclisma",250,"mag",{pm:14},R("bersaglio",3,6,4),A("cerchio",3),1.9,{elem:"fiamma"},"Distruzione su una vasta area."),
 S("lama_ombra","assassino","Lama d'Ombra",160,"fis",{pt:2},R("mischia",1,1,2),A("singolo"),1.2,{backBonus:0.4},"+40% se colpisci alle spalle."),
 S("passo_fantasma","assassino","Passo Fantasma",170,"supp",{pt:3},R("bersaglio",1,4,3),A("singolo"),0,{teleport:true,noLos:true},"Ti sposti alle spalle del nemico."),
 S("dardo_avvelenato","assassino","Dardo Avvelenato",170,"dist",{pt:3},R("arco",2,5,5),A("singolo"),0.9,{status:{id:"veleno",chance:90}},"Dardo con veleno potente."),
 S("recisione","assassino","Recisione",200,"fis",{pt:4},R("mischia",1,1,2),A("singolo"),1.2,{status:{id:"sanguinamento",chance:90},critAdd:20},"Taglio profondo che sanguina."),
 S("esecuzione","assassino","Esecuzione",250,"fis",{pt:7},R("mischia",1,1,2),A("singolo"),2.0,{backBonus:0.6,critAdd:40},"Il colpo finale dell'assassino."),
 S("richiamo_selvaggio","custode","Richiamo Selvaggio",160,"supp",{pt:3},R("se",0,0,0),A("cerchio",2),0,{buff:{atk:0.2,def:0.1,dur:3}},"Rafforza te e gli alleati vicini."),
 S("spine_vive","custode","Spine Vive",170,"dist",{pt:3},R("bersaglio",1,4,4),A("singolo"),0.9,{status:{id:"immobile",chance:75}},"Radici e spine bloccano il bersaglio."),
 S("freccia_tuono","custode","Freccia del Tuono",190,"dist",{pt:5},R("arco",2,6,5),A("croce",1),1.1,{elem:"fulmine"},"Freccia che esplode in una croce di fulmini."),
 S("guarigione_bosco","custode","Guarigione del Bosco",180,"cura",{pt:3},R("bersaglio",0,3,3),A("singolo"),1.2,{elem:"luce"},"Erbe e linfa curano un alleato."),
 S("cacciatore_supremo","custode","Cacciatore Supremo",250,"dist",{pt:7},R("arco",2,7,5),A("singolo"),2.0,{critAdd:30},"Il tiro perfetto del custode."),
 S("grido_guerra","signoreguerra","Grido di Guerra",160,"supp",{pt:3},R("se",0,0,0),A("cerchio",3),0,{buff:{atk:0.25,dur:3}},"+25% attacco agli alleati nel raggio."),
 S("spaccamondo","signoreguerra","Spaccamondo",190,"fis",{pt:5},R("se",0,0,0),A("cerchio",2),1.05,{ignoreFacing:true,status:{id:"prono",chance:60}},"Una scossa che atterra tutti."),
 S("sfondamento","signoreguerra","Sfondamento",180,"fis",{pt:4},R("linea",1,3,2),A("linea",3),1.2,{push:2},"Travolge in linea e spinge di 2."),
 S("trucida","signoreguerra","Trucida",200,"fis",{pt:5},R("mischia",1,1,2),A("singolo"),1.6,{status:{id:"sanguinamento",chance:80}},"Colpo mostruoso che lacera."),
 S("annientamento","signoreguerra","Annientamento",250,"fis",{pt:7},R("mischia",1,1,2),A("singolo"),2.2,{status:{id:"fragilita",chance:90}},"Un colpo che sfonda ogni difesa.")
);
TAC_REACTIONS.push(
 {id:"scudo_fede",job:"paladino",name:"Scudo della Fede",ap:200,chance:35,magReduce:0.45,desc:"35%: -45% danno magico subito."},
 {id:"controparata",job:"duellante",name:"Controparata",ap:200,chance:40,pow:0.9,desc:"40% di rispondere in mischia al 90%."},
 {id:"specchio_arcano",job:"arcimago",name:"Specchio Arcano",ap:200,chance:30,magReduce:0.5,desc:"30%: -50% danno magico subito."},
 {id:"evasione_totale",job:"assassino",name:"Evasione Totale",ap:200,chance:45,dodge:true,desc:"45% di evitare un colpo fisico."},
 {id:"tiro_vendetta",job:"custode",name:"Tiro di Vendetta",ap:200,chance:40,pow:1.0,range:true,desc:"40% di rispondere con un tiro al 100%."},
 {id:"furia_vendicativa",job:"signoreguerra",name:"Furia Vendicativa",ap:200,chance:45,pow:1.0,desc:"45% di rispondere in mischia al 100%."}
);
TAC_PASSIVES.push(
 {id:"aura_sacra",job:"paladino",name:"Aura Sacra",ap:180,heal:0.12,desc:"+12% cure."},
 {id:"stile_duellante",job:"duellante",name:"Stile del Duellante",ap:180,flankCrit:20,desc:"+20% critico su fianco e spalle."},
 {id:"mente_suprema",job:"arcimago",name:"Mente Suprema",ap:180,mat:0.15,desc:"+15% potenza magica."},
 {id:"ombra_viva",job:"assassino",name:"Ombra Viva",ap:180,flankCrit:25,desc:"+25% critico su fianco e spalle."},
 {id:"occhio_falco",job:"custode",name:"Occhio di Falco",ap:180,range:1,desc:"+1 portata agli attacchi a distanza."},
 {id:"sete_sangue",job:"signoreguerra",name:"Sete di Sangue",ap:180,lowHpDef:0.2,desc:"+20% difesa fisica sotto metà PF."}
);
["provocazione","trappola","marchio","ruggito"].forEach(id=>{ TAC_SKILLS.find(s=>s.id===id).hostile=true; });
["freccia_precisa","raffica","freccia_esplosiva","marchio"].forEach(id=>{ TAC_SKILLS.find(s=>s.id===id).req="arco"; });
TAC_SKILLS.find(s=>s.id==="passo_ombra").noLos=true;
/* ---------- 1.3.0: nuovi mestieri D&D e specializzazioni di sottoclasse ---------- */
// Mestieri base nuovi: bardo e druido (contenuti originali Mythrender)
Object.assign(TAC_JOBS,{
 bardo:{name:"Bardo",from:"Bard",role:"Supporto/controllo",res:"pm",mov:4,jmp:2,spd:2,hp:0.95,atk:0.8,mat:1.0,def:0.9,rsd:1.1,weapons:["pugnale","spada"],armor:["leggera"]},
 druido:{name:"Druido",from:"Druid",role:"Cura e controllo naturale",res:"pm",mov:4,jmp:2,spd:1,hp:1.0,atk:0.8,mat:1.15,def:0.95,rsd:1.2,weapons:["bastone","mazza"],armor:["leggera","media"]}
});
Object.assign(TAC_JOB_KIND_ADV,{bardo:["magic",1,4],druido:["magic",1,4]});
Object.assign(TAC_PROFILE_ADV,{bardo:"supporto",druido:"supporto"});

// ---- BARDO ----
TAC_SKILLS.push(
 S("bardo_nota_stonata","bardo","Nota Stonata",30,"mag",{pm:2},R("bersaglio",1,4,4),A("singolo"),1.2,{elem:"luce",status:{id:"silenzio",chance:25}},"Una nota acuta che fa vacillare il bersaglio."),
 S("bardo_canto_coraggio","bardo","Canto di Coraggio",30,"supp",{pm:3},R("bersaglio",0,3,3),A("cerchio",1),0,{buff:{atk:0.2,dur:2}},"Una melodia energica: gli alleati vicini colpiscono più forte."),
 S("bardo_ritornello_cura","bardo","Ritornello Curativo",60,"cura",{pm:4},R("bersaglio",0,3,3),A("singolo"),1.0,{},"Un ritornello che chiude le ferite di un alleato."),
 S("bardo_beffa_tagliente","bardo","Beffa Tagliente",60,"supp",{pm:3},R("bersaglio",1,4,4),A("singolo"),0,{hostile:true,taunt:2,status:{id:"debolezza",chance:50}},"Un insulto in rima: il nemico ti insegue, più debole."),
 S("bardo_ninnananna","bardo","Ninnananna",100,"supp",{pm:4},R("bersaglio",1,4,4),A("cerchio",1),0,{hostile:true,status:{id:"rallentato",chance:70}},"Una nenia dolce che appesantisce i movimenti dei nemici."),
 S("bardo_controcanto","bardo","Controcanto",100,"supp",{pm:4},R("bersaglio",0,3,3),A("singolo"),0,{cleanse:true,buff:{rsd:0.25,dur:2}},"Cancella gli effetti negativi e protegge dalla magia."),
 S("bardo_grido_risonante","bardo","Grido Risonante",120,"mag",{pm:5},R("mischia",1,2,2),A("cono",2),1.2,{elem:"fulmine",push:1,status:{id:"paura",chance:30}},"Un urlo d'onda che spinge indietro e spaventa."),
 S("bardo_danza_sipario","bardo","Danza del Sipario",140,"supp",{pm:5},R("se",0,0,0),A("cerchio",2),0,{teleport:true,buff:{def:0.15,dur:2}},"Un passo di danza ti sposta in un lampo, coprendo chi hai intorno."),
 S("bardo_inno_vittoria","bardo","Inno della Vittoria",160,"supp",{pm:7},R("bersaglio",0,3,3),A("cerchio",2),0,{buff:{atk:0.25,def:0.2,dur:3},status:{id:"accelerato",chance:60}},"Un inno solenne: alleati più forti, più duri e più veloci."),
 S("bardo_requiem_ombre","bardo","Requiem d'Ombre",160,"mag",{pm:8},R("bersaglio",1,4,4),A("cerchio",2),1.35,{elem:"ombra",status:{id:"paura",chance:60},mark:{dmgTaken:0.15,dur:2}},"Un canto funebre che spaventa e segna i nemici.")
);
TAC_REACTIONS.push(
 {id:"bardo_r_parata_ritmo",job:"bardo",name:"Parata a Ritmo",ap:120,chance:25,dodge:true,desc:"Segui il tempo e schivi il colpo."},
 {id:"bardo_r_eco_dissonante",job:"bardo",name:"Eco Dissonante",ap:160,chance:30,magReduce:0.4,desc:"Disturbi l'incantesimo in arrivo e ne riduci il danno."},
 {id:"bardo_r_stoccata_rima",job:"bardo",name:"Stoccata in Rima",ap:200,chance:25,pow:0.8,desc:"Rispondi a un attacco in mischia con un affondo secco."}
);
TAC_PASSIVES.push(
 {id:"bardo_p_orecchio_fine",job:"bardo",name:"Orecchio Fino",ap:120,gen:true,eva:6,desc:"Senti i colpi prima che arrivino: più evasione."},
 {id:"bardo_p_voce_calda",job:"bardo",name:"Voce Calda",ap:160,gen:true,healAdd:0.12,desc:"Le tue cure sono più efficaci."},
 {id:"bardo_p_factotum",job:"bardo",name:"Factotum",ap:200,gen:true,mulMat:0.08,hit:5,desc:"Un po' di tutto, fatto bene: più magia e precisione."}
);

// ---- DRUIDO ----
TAC_SKILLS.push(
 S("druido_spina_rovo","druido","Spina di Rovo",30,"mag",{pm:2},R("bersaglio",1,4,4),A("singolo"),1.2,{elem:"fisico",status:{id:"sanguinamento",chance:30}},"Un rovo scatta dal suolo e graffia il bersaglio."),
 S("druido_linfa_vitale","druido","Linfa Vitale",30,"cura",{pm:3},R("bersaglio",0,3,3),A("singolo"),0.9,{status:{id:"rigenerazione",chance:80}},"Linfa curativa che continua a ridare vigore."),
 S("druido_radici_afferranti","druido","Radici Afferranti",60,"supp",{pm:4},R("bersaglio",1,4,4),A("cerchio",1),0,{hostile:true,status:{id:"immobile",chance:60}},"Radici emergono e trattengono i piedi dei nemici."),
 S("druido_scintilla_tempesta","druido","Scintilla di Tempesta",60,"mag",{pm:4},R("bersaglio",1,4,4),A("singolo"),1.7,{elem:"fulmine",status:{id:"paralisi",chance:20}},"Un fulmine secco dal cielo."),
 S("druido_rugiada_pura","druido","Rugiada Pura",100,"cura",{pm:5},R("bersaglio",0,3,3),A("cerchio",1),0.9,{cleanse:true},"Rugiada che cura gli alleati e lava via i malanni."),
 S("druido_gelata_notturna","druido","Gelata Notturna",100,"mag",{pm:5},R("bersaglio",1,4,4),A("cerchio",1),1.4,{elem:"gelo",status:{id:"rallentato",chance:60}},"Un gelo improvviso che rallenta chi lo subisce."),
 S("druido_pelle_corteccia","druido","Pelle di Corteccia",120,"supp",{pm:4},R("bersaglio",0,3,3),A("singolo"),0,{buff:{def:0.25,rsd:0.15,shield:0.15,dur:3}},"La pelle diventa dura come legno vivo."),
 S("druido_ondata_fiamme","druido","Ondata di Fiamme",140,"mag",{pm:7},R("mischia",1,3,3),A("cono",3),1.6,{elem:"fiamma",status:{id:"bruciatura",chance:50}},"Il fuoco dilaga in un ventaglio ardente davanti a te."),
 S("druido_vento_spazzante","druido","Vento Spazzante",160,"mag",{pm:7},R("bersaglio",1,4,4),A("cerchio",2),1.3,{elem:"fulmine",push:2,status:{id:"prono",chance:40}},"Una raffica che scaraventa lontano e fa cadere."),
 S("druido_risveglio_bosco","druido","Risveglio del Bosco",160,"cura",{pm:11},R("bersaglio",0,3,3),A("cerchio",2),1.2,{cleanse:true,revive:0.25,status:{id:"benedizione",chance:70}},"Il bosco risponde: cura, purifica e rialza chi è caduto.")
);
TAC_REACTIONS.push(
 {id:"druido_r_spine_difesa",job:"druido",name:"Spine di Difesa",ap:120,chance:25,pow:0.7,desc:"Spine nascono dal terreno e colpiscono chi ti attacca."},
 {id:"druido_r_passo_foglia",job:"druido",name:"Passo di Foglia",ap:160,chance:25,dodge:true,desc:"Ti sposti leggero come foglia nel vento."},
 {id:"druido_r_pelle_ruvida",job:"druido",name:"Scorza Pronta",ap:200,chance:30,magReduce:0.4,desc:"La scorza assorbe parte dell'incantesimo."}
);
TAC_PASSIVES.push(
 {id:"druido_p_sangue_linfa",job:"druido",name:"Sangue di Linfa",ap:120,gen:true,healAdd:0.12,desc:"La natura amplifica le tue cure."},
 {id:"druido_p_pelle_muschio",job:"druido",name:"Pelle di Muschio",ap:160,gen:true,mulRsd:0.1,mulDef:0.05,desc:"Più resistenza alla magia e ai colpi: +5% difesa, +10% resistenza magica"},
 {id:"druido_p_furia_elementi",job:"druido",name:"Furia degli Elementi",ap:200,gen:true,mulMat:0.1,critAdd:6,desc:"Magia più potente e colpi critici più frequenti."}
);

// Mestieri base nuovi: monaco e stregone (contenuti originali Mythrender)
Object.assign(TAC_JOBS,{
  monaco:{name:"Monaco",from:"Monk",role:"Combattente senza armi/mobilità",res:"pt",mov:5,jmp:3,spd:2,hp:1.0,atk:1.1,mat:0.7,def:0.85,rsd:1.1,weapons:["bastone"],armor:["stoffa"]},
  stregone:{name:"Stregone",from:"Sorcerer",role:"Magia innata/elementi",res:"pm",mov:4,jmp:2,spd:1,hp:0.8,atk:0.6,mat:1.3,def:0.7,rsd:1.2,weapons:["bastone","pugnale"],armor:["stoffa"]}
});
Object.assign(TAC_JOB_KIND_ADV,{monaco:["melee",1,1],stregone:["magic",1,4]});
Object.assign(TAC_PROFILE_ADV,{monaco:"aggressivo",stregone:"cacciatore"});

TAC_SKILLS.push(
  S("mon_pugno_ferro","monaco","Pugno di ferro",30,"fis",{pt:0},R("mischia",1,1,2),A("singolo"),1.1,{},"Un pugno secco e preciso."),
  S("mon_calcio_basso","monaco","Calcio basso",30,"fis",{pt:1},R("mischia",1,1,2),A("singolo"),0.9,{status:{id:"prono",chance:30}},"Spazzi le gambe e puoi atterrare il bersaglio."),
  S("mon_raffica","monaco","Raffica di colpi",60,"fis",{pt:3},R("mischia",1,1,2),A("singolo"),0.4,{hits:3},"Tre colpi rapidi in successione."),
  S("mon_passo_vento","monaco","Passo del vento",60,"fis",{pt:2},R("bersaglio",2,4,3),A("singolo"),0.9,{leapTo:true},"Balzi accanto al nemico e lo colpisci."),
  S("mon_palmo_ki","monaco","Palmo del ki",100,"fis",{pt:4},R("bersaglio",1,3,3),A("singolo"),1.2,{push:1,elem:"luce"},"Onda di ki che respinge il bersaglio."),
  S("mon_colpo_stordente","monaco","Colpo stordente",120,"fis",{pt:5},R("mischia",1,1,2),A("singolo"),1.0,{status:{id:"paralisi",chance:40},hostile:true},"Colpisci un punto vitale e puoi paralizzare."),
  S("mon_corpo_diamante","monaco","Corpo di diamante",140,"supp",{pt:3},R("se",0,0,0),A("singolo"),0,{buff:{def:0.25,rsd:0.2,dur:3},cleanse:true},"Concentri il ki: difesa aumentata, malefici rimossi."),
  S("mon_tempesta_calci","monaco","Tempesta di calci",160,"fis",{pt:6},R("mischia",1,1,2),A("cerchio",1),0.9,{push:1},"Una giravolta di calci attorno a sé, spinge di 1."),
  S("mon_pioggia_pugni","monaco","Pioggia di pugni",160,"fis",{pt:7},R("mischia",1,1,2),A("singolo"),0.5,{hits:4,critAdd:15},"Quattro pugni a velocità impossibile."),
  S("mon_pugno_vuoto","monaco","Pugno del vuoto",160,"fis",{pt:10},R("mischia",1,1,2),A("singolo"),2.0,{never_miss:true,critAdd:20,ignoreFacing:true},"Il colpo perfetto: non si schiva.")
);
TAC_REACTIONS.push(
  {id:"mon_devia_colpi",job:"monaco",name:"Devia colpi",ap:150,chance:30,dodge:true,desc:"Pari o scansi l'attacco subito."},
  {id:"mon_risposta_mani_nude",job:"monaco",name:"Risposta a mani nude",ap:180,chance:30,pow:0.8,desc:"Contrattacchi in mischia a mani nude."},
  {id:"mon_flusso_ki",job:"monaco",name:"Flusso del ki",ap:200,chance:25,heal:0.1,desc:"Il ki fluisce e ripara parte del danno."}
);
TAC_PASSIVES.push(
  {id:"mon_difesa_disarmata",job:"monaco",name:"Difesa disarmata",ap:140,gen:true,mulDef:0.1,eva:5,desc:"Senza armatura pesante schivi meglio: +10% difesa, +5% elusione"},
  {id:"mon_arti_marziali",job:"monaco",name:"Arti marziali",ap:180,gen:true,mulAtk:0.1,hit:5,desc:"Colpi più precisi e potenti."},
  {id:"mon_autorigenerazione",job:"monaco",name:"Autorigenerazione",ap:220,gen:true,healAdd:0.1,below:0.5,desc:"Sotto metà PF recuperi più in fretta."}
);

TAC_SKILLS.push(
  S("str_dardo_arcano","stregone","Dardo innato",30,"mag",{pm:1},R("bersaglio",1,4,4),A("singolo"),1.1,{elem:"luce"},"Un dardo di energia che nasce dal sangue."),
  S("str_scintilla","stregone","Scintilla",30,"mag",{pm:2},R("bersaglio",1,4,4),A("singolo"),1.0,{elem:"fulmine",status:{id:"paralisi",chance:15}},"Scarica elettrica che può bloccare."),
  S("str_fiamma_innata","stregone","Fiamma innata",60,"mag",{pm:4},R("bersaglio",1,4,4),A("cerchio",1),1.1,{elem:"fiamma",status:{id:"bruciatura",chance:35}},"Fuoco che esplode senza studio."),
  S("str_gelo_sangue","stregone","Brina del sangue",60,"mag",{pm:3},R("bersaglio",1,4,4),A("singolo"),1.1,{elem:"gelo",status:{id:"rallentato",chance:50}},"Gelo che rallenta il bersaglio."),
  S("str_catena_fulmini","stregone","Fulmini a salti",100,"mag",{pm:5},R("bersaglio",1,4,4),A("cerchio",1),1.1,{elem:"fulmine",conductive_bonus:0.25},"Il fulmine salta, più forte sui bagnati."),
  S("str_ombra_viva","stregone","Ombra viva",120,"mag",{pm:4},R("bersaglio",1,4,4),A("singolo"),1.0,{elem:"ombra",status:{id:"paura",chance:40},hostile:true},"Un'ombra terrorizza il bersaglio."),
  S("str_potenza_innata","stregone","Potenza innata",140,"supp",{pm:3},R("se",0,0,0),A("singolo"),0,{buff:{atk:0.3,dur:3}},"Metamagia: potenzia i prossimi incantesimi."),
  S("str_passo_caotico","stregone","Passo caotico",160,"supp",{pm:3},R("bersaglio",1,4,4),A("singolo"),0,{teleport:true},"Si smaterializza e riappare altrove."),
  S("str_tempesta_elementale","stregone","Tempesta elementale",160,"mag",{pm:9},R("bersaglio",2,5,4),A("cerchio",2),1.3,{elem:"fiamma",status:{id:"bruciatura",chance:30}},"Una tempesta di fuoco e vento."),
  S("str_ira_drago","stregone","Ira del drago",160,"mag",{pm:12},R("bersaglio",1,3,3),A("cono",3),1.6,{elem:"fiamma",critAdd:15,status:{id:"bruciatura",chance:40}},"Soffio di fuoco dal sangue antico.")
);
TAC_REACTIONS.push(
  {id:"str_scudo_arcano",job:"stregone",name:"Scudo arcano",ap:160,chance:30,magReduce:0.4,desc:"Un velo di magia attutisce gli incantesimi."},
  {id:"str_scintilla_ritorsione",job:"stregone",name:"Scintilla di ritorsione",ap:200,chance:30,pow:0.7,range:true,desc:"Risponde con una scarica a distanza."},
  {id:"str_sangue_ribollente",job:"stregone",name:"Sangue ribollente",ap:220,chance:25,atkBuff:0.15,desc:"Il dolore accende la magia: attacco aumentato."}
);
TAC_PASSIVES.push(
  {id:"str_stregoneria_innata",job:"stregone",name:"Stregoneria innata",ap:140,gen:true,mulMat:0.1,desc:"La magia scorre più forte."},
  {id:"str_fonte_magia",job:"stregone",name:"Fonte di magia",ap:180,gen:true,mulRsd:0.1,critAdd:5,desc:"Resistenza magica e colpi critici migliori."},
  {id:"str_apoteosi",job:"stregone",name:"Apoteosi arcana",ap:240,gen:true,mulMat:0.12,below:0.5,desc:"Sotto metà PF la magia esplode."}
);

// Mestieri base nuovi: Warlock e Artificiere (originali Mythrender)
Object.assign(TAC_JOBS,{
  warlock:{name:"Warlock",from:"Warlock",role:"Danni a distanza/maledizioni",res:"pm",mov:4,jmp:2,spd:1,hp:0.95,atk:0.8,mat:1.25,def:0.85,rsd:1.2,weapons:["pugnale","bastone"],armor:["stoffa","leggera"]},
  artificiere:{name:"Artificiere",from:"Artificer",role:"Supporto/danni con congegni",res:"pm",mov:4,jmp:2,spd:1,hp:1.0,atk:0.9,mat:1.1,def:1.0,rsd:1.0,weapons:["mazza","martello","pugnale"],armor:["leggera","media"]}
});
Object.assign(TAC_JOB_KIND_ADV,{warlock:["magic",1,4],artificiere:["ranged",2,5]});
Object.assign(TAC_PROFILE_ADV,{warlock:"aggressivo",artificiere:"supporto"});

TAC_SKILLS.push(
 S("warlock_dardo_patto","warlock","Dardo del patto",30,"mag",{pm:2},R("bersaglio",1,4,4),A("singolo"),1.2,{elem:"ombra"},"Un dardo di energia oscura donata dal patrono."),
 S("warlock_sguardo_vuoto","warlock","Sguardo del vuoto",30,"mag",{pm:2},R("bersaglio",1,3,4),A("singolo"),0.6,{elem:"ombra",status:{id:"paura",chance:40},hostile:true},"Fissi il bersaglio e gli semini il panico."),
 S("warlock_marchio_debito","warlock","Marchio del debito",60,"mag",{pm:3},R("bersaglio",1,4,4),A("singolo"),0.7,{elem:"ombra",mark:{dmgTaken:0.2,dur:2}},"Segna il nemico: subirà più danni."),
 S("warlock_morso_ombra","warlock","Morso d'ombra",60,"mag",{pm:3},R("bersaglio",1,3,3),A("singolo"),1.3,{elem:"ombra",status:{id:"debolezza",chance:35}},"Le ombre addentano e svuotano le forze."),
 S("warlock_sete_patrono","warlock","Sete del patrono",100,"mag",{pm:4},R("bersaglio",1,3,3),A("singolo"),1.4,{elem:"ombra",status:{id:"sanguinamento",chance:50}},"Prosciughi il vigore del bersaglio a favore del patrono."),
 S("warlock_velo_crepuscolo","warlock","Velo di crepuscolo",120,"supp",{pm:4},R("se",0,0,0),A("singolo"),0,{buff:{def:0.2,rsd:0.2,dur:3}},"Ti avvolgi nell'ombra: difesa e resistenza salgono."),
 S("warlock_passo_vuoto","warlock","Passo nel vuoto",120,"mag",{pm:4},R("bersaglio",1,4,4),A("singolo"),0.9,{elem:"ombra",teleport:true},"Scivoli oltre il velo e colpisci dal nulla."),
 S("warlock_maledizione_tarlo","warlock","Maledizione del tarlo",140,"mag",{pm:5},R("bersaglio",1,4,4),A("cerchio",1),0.8,{elem:"ombra",status:{id:"fragilita",chance:60},hostile:true},"Una maledizione che sgretola le difese in area."),
 S("warlock_catene_abisso","warlock","Catene dell'abisso",160,"mag",{pm:6},R("bersaglio",1,4,4),A("singolo"),1.1,{elem:"ombra",status:{id:"immobile",chance:50},hostile:true},"Catene nere inchiodano il bersaglio al suolo."),
 S("warlock_arcano_sommo","warlock","Arcano sommo",160,"mag",{pm:10},R("bersaglio",1,4,4),A("cerchio",2),1.6,{elem:"ombra",critAdd:15},"L'ultimo sigillo del patto: devastazione d'ombra.")
);
TAC_REACTIONS.push(
 {id:"warlock_r_ritorsione",job:"warlock",name:"Ritorsione del patto",ap:140,chance:25,pow:0.8,range:true,desc:"Il patrono risponde all'offesa con un dardo oscuro."},
 {id:"warlock_r_ombra_fuga",job:"warlock",name:"Ombra in fuga",ap:180,chance:20,dodge:true,desc:"Ti dissolvi in ombra e schivi il colpo."},
 {id:"warlock_r_scudo_vuoto",job:"warlock",name:"Scudo del vuoto",ap:200,chance:30,magReduce:0.4,desc:"Il vuoto assorbe parte della magia ricevuta."}
);
TAC_PASSIVES.push(
 {id:"warlock_p_suppliche",job:"warlock",name:"Suppliche occulte",ap:140,gen:true,mulMat:0.1,desc:"Il patrono esaudisce: potere magico più alto."},
 {id:"warlock_p_scaltrezza",job:"warlock",name:"Scaltrezza del patto",ap:160,gen:true,hit:6,critAdd:6,desc:"Mira più precisa e colpi critici più frequenti."},
 {id:"warlock_p_volonta",job:"warlock",name:"Volontà ferrea",ap:200,gen:true,mulRsd:0.1,below:0.5,desc:"Sotto metà PF la mente resiste meglio alle magie."}
);

TAC_SKILLS.push(
 S("artificiere_scintilla_ingranaggio","artificiere","Scintilla d'ingranaggio",30,"dist",{pm:2},R("bersaglio",1,4,4),A("singolo"),1.2,{elem:"fulmine"},"Un congegno scarica una scintilla sul bersaglio."),
 S("artificiere_armeggiare","artificiere","Ritocco",30,"supp",{pm:2},R("bersaglio",0,2,3),A("singolo"),0,{buff:{def:0.15,dur:2}},"Un ritocco veloce all'armatura di un alleato."),
 S("artificiere_bomba_fumo","artificiere","Bomba fumogena",60,"dist",{pm:3},R("bersaglio",1,4,4),A("cerchio",1),0.5,{status:{id:"cecita",chance:50},hostile:true},"Una nube densa acceca chi la respira."),
 S("artificiere_bomba_acida","artificiere","Bomba acida",60,"dist",{pm:3},R("bersaglio",1,4,4),A("cerchio",1),1.0,{status:{id:"veleno",chance:50}},"Un ordigno che rilascia un liquido corrosivo."),
 S("artificiere_infusione_arma","artificiere","Arma Infusa",100,"supp",{pm:4},R("bersaglio",0,3,3),A("singolo"),0,{buff:{atk:0.25,dur:3}},"Infondi energia in un'arma alleata: più attacco."),
 S("artificiere_riparazione","artificiere","Ricucitura meccanica",100,"cura",{pm:4},R("bersaglio",0,3,3),A("singolo"),1.2,{},"Ricuci ferite e ammaccature con arte meccanica."),
 S("artificiere_scudo_cinetico","artificiere","Scudo cinetico",120,"supp",{pm:4},R("bersaglio",0,3,3),A("singolo"),0,{buff:{shield:0.3,dur:3}},"Un campo di forza assorbe i colpi di un alleato."),
 S("artificiere_granata_gelo","artificiere","Granata a gelo",140,"dist",{pm:5},R("bersaglio",1,4,4),A("cerchio",1),1.0,{elem:"gelo",status:{id:"rallentato",chance:60}},"Una granata che congela e rallenta."),
 S("artificiere_lampo_genio","artificiere","Lampo d'ingegno",160,"supp",{pm:5},R("bersaglio",0,3,3),A("singolo"),0,{cleanse:true,buff:{atk:0.15,rsd:0.15,dur:2}},"Rimuovi i malanni e potenzi un alleato."),
 S("artificiere_cannone_arcano","artificiere","Cannone arcano",160,"dist",{pm:9},R("linea",1,5,3),A("linea",4),1.5,{elem:"fiamma",push:1},"Una raffica in linea che spinge indietro i nemici.")
);
TAC_REACTIONS.push(
 {id:"artificiere_r_contromisura",job:"artificiere",name:"Contromisura",ap:140,chance:25,pow:0.8,range:true,desc:"Un congegno scatta e risponde al colpo."},
 {id:"artificiere_r_placca",job:"artificiere",name:"Placca d'emergenza",ap:180,chance:30,magReduce:0.35,desc:"Una placca assorbe parte della magia."},
 {id:"artificiere_r_riparo",job:"artificiere",name:"Riparo istantaneo",ap:220,chance:20,heal:0.1,desc:"Un meccanismo ripara le ferite subite."}
);
TAC_PASSIVES.push(
 {id:"artificiere_p_maestria",job:"artificiere",name:"Maestria degli strumenti",ap:140,gen:true,mulMat:0.08,hit:4,desc:"Strumenti giusti: +8% magia, +4% precisione"},
 {id:"artificiere_p_corazza",job:"artificiere",name:"Corazza rinforzata",ap:160,gen:true,mulDef:0.1,desc:"L'equipaggiamento è irrobustito: difesa più alta."},
 {id:"artificiere_p_anima",job:"artificiere",name:"Anima dell'artificio",ap:200,gen:true,healAdd:0.1,eva:5,desc:"Congegni vigili: cure migliori e più schivata."}
);

// Specializzazioni di sottoclasse: barbaro, guerriero, paladino (contenuti originali Mythrender)
TAC_SKILLS.push(
 S("barbaro_cammino_del_berserker_1","barbaro","Frenesia Cieca",200,"fis",{"pt":3},R("mischia",1,1,2),A("singolo"),0.6,{"hits":2,"sub":"cammino_del_berserker","subName":"Cammino del berserker"},"Due colpi furiosi di fila, senza guardarsi le spalle."),
 S("barbaro_cammino_del_berserker_2","barbaro","Sguardo da Belva",280,"fis",{"pt":5},R("se",0,0,0),A("cerchio",1),0.8,{"hostile":true,"status":{"id":"paura","chance":50},"sub":"cammino_del_berserker","subName":"Cammino del berserker"},"Ruggito che gela i nemici vicini."),
 S("barbaro_cammino_del_cuore_selvaggio_1","barbaro","Morso dell'Orso",200,"fis",{"pt":4},R("mischia",1,1,2),A("singolo"),1.2,{"buff":{"def":0.15,"dur":2},"sub":"cammino_del_cuore_selvaggio","subName":"Cammino del Cuore Selvaggio"},"Colpo pesante che ti rende più coriaceo."),
 S("barbaro_cammino_del_cuore_selvaggio_2","barbaro","Balzo del Falco",300,"fis",{"pt":6},R("bersaglio",2,4,4),A("singolo"),1.3,{"leapTo":true,"critAdd":20,"sub":"cammino_del_cuore_selvaggio","subName":"Cammino del Cuore Selvaggio"},"Salti sul bersaglio e lo colpisci al punto giusto."),
 S("barbaro_cammino_del_guardiano_ancest_1","barbaro","Scudo degli Avi",200,"supp",{"pt":4},R("bersaglio",0,3,4),A("cerchio",1),0,{"buff":{"def":0.2,"dur":2},"sub":"cammino_del_guardiano_ancest","subName":"Cammino del Guardiano Ancestrale"},"Spiriti antichi coprono gli alleati vicini."),
 S("barbaro_cammino_del_guardiano_ancest_2","barbaro","Lancia Spettrale",300,"fis",{"pt":6},R("bersaglio",1,3,4),A("linea",3),1,{"elem":"luce","mark":{"dmgTaken":0.15,"dur":2},"sub":"cammino_del_guardiano_ancest","subName":"Cammino del Guardiano Ancestrale"},"Una lancia di luce attraversa la fila di nemici."),
 S("barbaro_cammino_del_guerriero_totemi_1","barbaro","Zanna del Lupo",200,"fis",{"pt":3},R("mischia",1,1,2),A("singolo"),1.1,{"status":{"id":"sanguinamento","chance":40},"sub":"cammino_del_guerriero_totemi","subName":"Cammino del Guerriero Totemico"},"Fendente a zanna che apre una ferita."),
 S("barbaro_cammino_del_guerriero_totemi_2","barbaro","Urlo dell'Alce",280,"fis",{"pt":6},R("se",0,0,0),A("cerchio",1),0.9,{"push":1,"status":{"id":"prono","chance":30},"sub":"cammino_del_guerriero_totemi","subName":"Cammino del Guerriero Totemico"},"Un'ondata di forza che respinge chi ti circonda."),
 S("barbaro_cammino_del_vaso_fulminante_1","barbaro","Scarica Nervosa",220,"fis",{"pt":4},R("mischia",1,1,2),A("singolo"),1.1,{"elem":"fulmine","status":{"id":"paralisi","chance":20},"conductive_bonus":0.25,"sub":"cammino_del_vaso_fulminante","subName":"Cammino del Vaso Fulminante"},"Colpo carico di corrente, più forte su chi conduce."),
 S("barbaro_cammino_del_vaso_fulminante_2","barbaro","Passo Lampo",320,"fis",{"pt":6},R("bersaglio",2,4,4),A("singolo"),1.4,{"elem":"fulmine","leapTo":true,"sub":"cammino_del_vaso_fulminante","subName":"Cammino del Vaso Fulminante"},"Ti lanci sul nemico in un lampo."),
 S("barbaro_cammino_dell_albero_del_mond_1","barbaro","Radici Strette",200,"supp",{"pt":4},R("bersaglio",1,3,4),A("singolo"),0.8,{"hostile":true,"status":{"id":"immobile","chance":50},"sub":"cammino_dell_albero_del_mond","subName":"Cammino dell'Albero del Mondo"},"Radici spettrali afferrano il bersaglio."),
 S("barbaro_cammino_dell_albero_del_mond_2","barbaro","Battito delle Fronde",300,"supp",{"pt":6},R("bersaglio",0,3,4),A("cerchio",1),0,{"status":{"id":"rigenerazione","chance":100},"buff":{"shield":0.2,"dur":2},"sub":"cammino_dell_albero_del_mond","subName":"Cammino dell'Albero del Mondo"},"Linfa vitale protegge e rigenera gli alleati."),
 S("barbaro_cammino_dell_araldo_della_te_1","barbaro","Raffica d'Aura",200,"fis",{"pt":4},R("se",0,0,0),A("cerchio",1),0.9,{"elem":"fulmine","status":{"id":"cecita","chance":30},"sub":"cammino_dell_araldo_della_te","subName":"Cammino dell'Araldo della Tempesta"},"L'aura esplode in lampi attorno a te."),
 S("barbaro_cammino_dell_araldo_della_te_2","barbaro","Bufera Furiosa",320,"fis",{"pt":8},R("se",0,0,0),A("cerchio",2),1,{"elem":"gelo","push":1,"status":{"id":"rallentato","chance":40},"sub":"cammino_dell_araldo_della_te","subName":"Cammino dell'Araldo della Tempesta"},"Una bufera ti circonda e spinge via i nemici."),
 S("barbaro_cammino_della_bestia_1","barbaro","Artigli Rapaci",200,"fis",{"pt":3},R("mischia",1,1,2),A("singolo"),0.6,{"hits":2,"status":{"id":"sanguinamento","chance":30},"sub":"cammino_della_bestia","subName":"Cammino della Bestia"},"Due artigliate rapide."),
 S("barbaro_cammino_della_bestia_2","barbaro","Chiamata alla Caccia",300,"supp",{"pt":6},R("bersaglio",0,3,4),A("cerchio",2),0,{"buff":{"atk":0.2,"dur":2},"status":{"id":"accelerato","chance":100},"sub":"cammino_della_bestia","subName":"Cammino della Bestia"},"Un richiamo che lancia gli alleati all'inseguimento."),
 S("barbaro_cammino_della_furia_sepolta_1","barbaro","Tocco della Fossa",200,"fis",{"pt":3},R("mischia",1,1,2),A("singolo"),1.1,{"elem":"ombra","status":{"id":"debolezza","chance":40},"sub":"cammino_della_furia_sepolta","subName":"Cammino della Furia Sepolta"},"Un colpo gelido che toglie forza."),
 S("barbaro_cammino_della_furia_sepolta_2","barbaro","Rabbia Insepolta",320,"fis",{"pt":7},R("se",0,0,0),A("cerchio",1),1.2,{"elem":"ombra","status":{"id":"paura","chance":40},"sub":"cammino_della_furia_sepolta","subName":"Cammino della Furia Sepolta"},"La furia dei morti esplode attorno a te."),
 S("barbaro_cammino_della_magia_selvaggi_1","barbaro","Impeto Instabile",200,"fis",{"pt":4},R("bersaglio",1,3,4),A("singolo"),1.3,{"elem":"fiamma","status":{"id":"bruciatura","chance":30},"sub":"cammino_della_magia_selvaggi","subName":"Cammino della Magia Selvaggia"},"Un'ondata di energia imprevedibile."),
 S("barbaro_cammino_della_magia_selvaggi_2","barbaro","Onda Caotica",320,"fis",{"pt":7},R("bersaglio",1,4,4),A("cerchio",1),1.1,{"elem":"luce","push":1,"status":{"id":"silenzio","chance":30},"sub":"cammino_della_magia_selvaggi","subName":"Cammino della Magia Selvaggia"},"Magia selvaggia che spazza l'area, spinge di 1."),
 S("barbaro_cammino_dello_zelota_1","barbaro","Colpo Votato",200,"fis",{"pt":4},R("mischia",1,1,2),A("singolo"),1.3,{"elem":"luce","critAdd":15,"sub":"cammino_dello_zelota","subName":"Cammino dello Zelota"},"Fendente benedetto dalla furia divina."),
 S("barbaro_cammino_dello_zelota_2","barbaro","Fervore Zelante",300,"supp",{"pt":5},R("se",0,0,0),A("singolo"),0,{"buff":{"atk":0.25,"rsd":0.15,"dur":3},"cleanse":true,"sub":"cammino_dello_zelota","subName":"Cammino dello Zelota"},"Ti purifichi e combatti con fervore."),
 S("guerriero_arciere_arcano_1","guerriero","Freccia Incantata",200,"dist",{"pt":4},R("arco",2,5,5),A("singolo"),1.4,{"elem":"fulmine","req":"arco","sub":"arciere_arcano","subName":"Arciere Arcano"},"Un dardo carico di energia arcana."),
 S("guerriero_arciere_arcano_2","guerriero","Tiro Curvo",300,"dist",{"pt":7},R("arco",3,5,5),A("singolo"),1.5,{"elem":"luce","req":"arco","noLos":true,"status":{"id":"marchio","chance":40},"sub":"arciere_arcano","subName":"Arciere Arcano"},"La freccia aggira gli ostacoli e marchia il bersaglio."),
 S("guerriero_cacciatore_d_incubi_1","guerriero","Marchio Notturno",200,"supp",{"pt":3},R("bersaglio",1,4,4),A("singolo"),0.7,{"elem":"ombra","hostile":true,"mark":{"dmgTaken":0.2,"dur":2},"sub":"cacciatore_d_incubi","subName":"Cacciatore d'Incubi"},"Segni la preda: subirà di più."),
 S("guerriero_cacciatore_d_incubi_2","guerriero","L'Ultima Notte",350,"fis",{"pt":8},R("mischia",1,1,2),A("singolo"),1.7,{"elem":"ombra","backBonus":0.4,"critAdd":15,"sub":"cacciatore_d_incubi","subName":"Cacciatore d'Incubi"},"Colpo mortale, devastante alle spalle."),
 S("guerriero_campione_1","guerriero","Colpo Fatale",200,"fis",{"pt":3},R("mischia",1,1,2),A("singolo"),1.2,{"critAdd":30,"sub":"campione","subName":"Campione"},"Un fendente cercato nel punto più debole."),
 S("guerriero_campione_2","guerriero","Sforzo Eroico",320,"fis",{"pt":6},R("mischia",1,1,2),A("singolo"),0.9,{"hits":2,"critAdd":25,"sub":"campione","subName":"Campione"},"Due colpi con tutta la forza che hai."),
 S("guerriero_cavaliere_1","guerriero","Carica a Cavallo",220,"fis",{"pt":4},R("bersaglio",2,4,4),A("singolo"),1.2,{"leapTo":true,"push":1,"sub":"cavaliere","subName":"Cavaliere"},"Carichi il nemico e lo spingi indietro."),
 S("guerriero_cavaliere_2","guerriero","Voto della Staffa",300,"fis",{"pt":5},R("mischia",1,1,2),A("singolo"),1,{"taunt":2,"buff":{"def":0.2,"dur":2},"sub":"cavaliere","subName":"Cavaliere"},"Costringi il nemico a guardarti."),
 S("guerriero_cavaliere_del_cuore_infranto_1","guerriero","Grido Straziante",200,"mag",{"pt":4},R("bersaglio",1,3,4),A("cerchio",1),0.8,{"elem":"ombra","hostile":true,"status":{"id":"paura","chance":40},"sub":"cavaliere_del_cuore_infranto","subName":"Cavaliere del Cuore Infranto"},"Un lamento che spezza il morale."),
 S("guerriero_cavaliere_del_cuore_infranto_2","guerriero","Cuore Corazzato",300,"supp",{"pt":5},R("se",0,0,0),A("singolo"),0,{"buff":{"def":0.25,"rsd":0.15,"dur":3},"cleanse":true,"sub":"cavaliere_del_cuore_infranto","subName":"Cavaliere del Cuore Infranto"},"Seppellisci il dolore e ti rinforzi."),
 S("guerriero_cavaliere_mistico_1","guerriero","Lama Legata",200,"fis",{"pt":3},R("mischia",1,1,2),A("singolo"),1.2,{"elem":"fulmine","sub":"cavaliere_mistico","subName":"Cavaliere Mistico"},"Colpo di spada con una scintilla arcana."),
 S("guerriero_cavaliere_mistico_2","guerriero","Sigillo Runico",300,"mag",{"pt":5},R("bersaglio",1,3,4),A("singolo"),1,{"elem":"ombra","hostile":true,"status":{"id":"silenzio","chance":50},"sub":"cavaliere_mistico","subName":"Cavaliere Mistico"},"Un sigillo che soffoca le magie del bersaglio."),
 S("guerriero_cavaliere_runico_1","guerriero","Runa del Gigante",220,"fis",{"pt":4},R("mischia",1,1,2),A("singolo"),1.3,{"elem":"gelo","status":{"id":"rallentato","chance":30},"sub":"cavaliere_runico","subName":"Cavaliere Runico"},"Una runa di gelo incisa nel colpo."),
 S("guerriero_cavaliere_runico_2","guerriero","Statura Torreggiante",320,"fis",{"pt":7},R("se",0,0,0),A("cerchio",1),1,{"push":1,"buff":{"atk":0.2,"dur":2},"sub":"cavaliere_runico","subName":"Cavaliere Runico"},"Cresci di statura e spazzi chi ti sta vicino, spinge di 1."),
 S("guerriero_duellante_1","guerriero","Finta e Affondo",200,"fis",{"pt":3},R("mischia",1,1,2),A("singolo"),1.2,{"never_miss":true,"ignoreFacing":true,"sub":"duellante","subName":"Duellante"},"Un affondo che non si schiva."),
 S("guerriero_duellante_2","guerriero","Risposta Mortale",320,"fis",{"pt":6},R("mischia",1,1,2),A("singolo"),0.9,{"hits":2,"critAdd":20,"sub":"duellante","subName":"Duellante"},"Parata e doppio colpo preciso."),
 S("guerriero_guardiano_della_piaga_1","guerriero","Sfregio Tossico",200,"fis",{"pt":3},R("mischia",1,1,2),A("singolo"),1,{"status":{"id":"veleno","chance":60},"sub":"guardiano_della_piaga","subName":"Guardiano della Piaga"},"Un taglio che lascia un veleno nella ferita."),
 S("guerriero_guardiano_della_piaga_2","guerriero","Epidemia",320,"fis",{"pt":7},R("bersaglio",1,3,4),A("cerchio",1),0.8,{"status":{"id":"veleno","chance":70},"sub":"guardiano_della_piaga","subName":"Guardiano della Piaga"},"Il contagio si diffonde tra i nemici vicini."),
 S("guerriero_guerriero_psionico_1","guerriero","Urto Invisibile",200,"mag",{"pt":4},R("bersaglio",1,4,4),A("singolo"),1,{"elem":"luce","push":2,"sub":"guerriero_psionico","subName":"Guerriero Psionico"},"Un'onda invisibile scaglia il nemico lontano."),
 S("guerriero_guerriero_psionico_2","guerriero","Fortezza Psionica",300,"supp",{"pt":5},R("se",0,0,0),A("singolo"),0,{"buff":{"shield":0.3,"def":0.15,"dur":2},"sub":"guerriero_psionico","subName":"Guerriero Psionico"},"Una barriera mentale ti avvolge."),
 S("guerriero_maestro_di_battaglia_1","guerriero","Sgambetto Studiato",200,"fis",{"pt":3},R("mischia",1,1,2),A("singolo"),1,{"status":{"id":"prono","chance":50},"sub":"maestro_di_battaglia","subName":"Maestro di Battaglia"},"Colpo basso che mette a terra l'avversario."),
 S("guerriero_maestro_di_battaglia_2","guerriero","Ordine Secco",300,"supp",{"pt":5},R("bersaglio",0,3,4),A("singolo"),0,{"buff":{"atk":0.2,"dur":2},"status":{"id":"accelerato","chance":100},"sub":"maestro_di_battaglia","subName":"Maestro di Battaglia"},"Un ordine secco: l'alleato scatta e colpisce."),
 S("guerriero_pacificatore_1","guerriero","Colpo che Placa",200,"fis",{"pt":3},R("mischia",1,1,2),A("singolo"),0.9,{"status":{"id":"debolezza","chance":60},"sub":"pacificatore","subName":"Pacificatore"},"Un colpo misurato che toglie forza, non vita."),
 S("guerriero_pacificatore_2","guerriero","Presenza Calmante",300,"supp",{"pt":6},R("se",0,0,0),A("cerchio",2),0,{"hostile":true,"status":{"id":"rallentato","chance":60},"sub":"pacificatore","subName":"Pacificatore"},"La tua calma frena chi ti sta intorno."),
 S("guerriero_samurai_1","guerriero","Spirito Combattivo",200,"supp",{"pt":3},R("se",0,0,0),A("singolo"),0,{"buff":{"atk":0.25,"shield":0.15,"dur":2},"sub":"samurai","subName":"Samurai"},"Ti concentri: più forza e un po' di scudo."),
 S("guerriero_samurai_2","guerriero","Colpo Rapido",320,"fis",{"pt":6},R("mischia",1,1,2),A("singolo"),0.6,{"hits":3,"sub":"samurai","subName":"Samurai"},"Tre tagli rapidissimi."),
 S("guerriero_spadamante_1","guerriero","Lama Incantata",220,"fis",{"pt":4},R("mischia",1,1,2),A("singolo"),1.2,{"elem":"fiamma","status":{"id":"bruciatura","chance":30},"sub":"spadamante","subName":"Spadamante"},"La lama prende fuoco al contatto."),
 S("guerriero_spadamante_2","guerriero","Fendente Arcano",320,"fis",{"pt":6},R("linea",1,3,3),A("linea",3),1.3,{"elem":"gelo","sub":"spadamante","subName":"Spadamante"},"Un fendente di gelo percorre una linea."),
 S("guerriero_tiratore_1","guerriero","Raffica Rapida",200,"dist",{"pt":4},R("bersaglio",2,4,4),A("singolo"),0.7,{"hits":2,"sub":"tiratore","subName":"Tiratore"},"Due colpi ravvicinati a distanza."),
 S("guerriero_tiratore_2","guerriero","Colpo Perforante",320,"dist",{"pt":6},R("linea",2,5,5),A("linea",3),1.5,{"sub":"tiratore","subName":"Tiratore"},"Un proiettile che attraversa tutta la linea."),
 S("paladino_giuramento_degli_antichi_1","paladino","Collera Vegetale",220,"mag",{"pm":4},R("bersaglio",1,4,4),A("singolo"),1,{"hostile":true,"status":{"id":"immobile","chance":60},"sub":"giuramento_degli_antichi","subName":"Giuramento degli Antichi"},"Rampicanti afferrano il nemico e lo inchiodano."),
 S("paladino_giuramento_degli_antichi_2","paladino","Aura di Guardia",300,"supp",{"pm":6},R("bersaglio",0,3,4),A("cerchio",2),0,{"buff":{"rsd":0.25,"dur":3},"status":{"id":"rigenerazione","chance":100},"sub":"giuramento_degli_antichi","subName":"Giuramento degli Antichi"},"Un'aura verde protegge dalla magia e rigenera."),
 S("paladino_giuramento_dei_vigilanti_1","paladino","Sentinella Desta",200,"fis",{"pt":3},R("mischia",1,1,2),A("singolo"),1.1,{"mark":{"dmgTaken":0.15,"dur":2},"sub":"giuramento_dei_vigilanti","subName":"Giuramento dei Vigilanti"},"Colpo che segna chi minaccia gli altri."),
 S("paladino_giuramento_dei_vigilanti_2","paladino","Baluardo dei Mortali",300,"supp",{"pt":5},R("se",0,0,0),A("cerchio",1),0,{"buff":{"def":0.25,"shield":0.2,"dur":2},"sub":"giuramento_dei_vigilanti","subName":"Giuramento dei Vigilanti"},"Fai scudo a chi ti sta accanto."),
 S("paladino_giuramento_del_velo_1","paladino","Confine Sacro",200,"fis",{"pt":3},R("mischia",1,1,2),A("singolo"),1,{"elem":"luce","push":2,"sub":"giuramento_del_velo","subName":"Giuramento del Velo"},"Un colpo che respinge oltre il confine."),
 S("paladino_giuramento_del_velo_2","paladino","Il Velo Non Passa",320,"mag",{"pm":6},R("linea",1,3,3),A("linea",3),1.1,{"elem":"luce","push":1,"hostile":true,"status":{"id":"immobile","chance":40},"sub":"giuramento_del_velo","subName":"Giuramento del Velo"},"Un muro di luce frena la fila nemica, spinge di 1."),
 S("paladino_giuramento_della_conquista_1","paladino","Sguardo Sprezzante",200,"mag",{"pt":4},R("bersaglio",1,3,4),A("cerchio",1),0.7,{"elem":"ombra","hostile":true,"status":{"id":"paura","chance":60},"sub":"giuramento_della_conquista","subName":"Giuramento della Conquista"},"Un'occhiata sdegnosa che piega la volontà."),
 S("paladino_giuramento_della_conquista_2","paladino","Conquistatore",330,"fis",{"pt":7},R("mischia",1,1,2),A("singolo"),1.6,{"status":{"id":"prono","chance":40},"sub":"giuramento_della_conquista","subName":"Giuramento della Conquista"},"Un colpo schiacciante che atterra."),
 S("paladino_giuramento_della_gloria_1","paladino","Impresa Eroica",200,"fis",{"pt":4},R("mischia",1,1,2),A("singolo"),1.2,{"buff":{"atk":0.15,"dur":2},"sub":"giuramento_della_gloria","subName":"Giuramento della Gloria"},"Un colpo che ti carica di gloria."),
 S("paladino_giuramento_della_gloria_2","paladino","Ispiratore Glorioso",300,"cura",{"pm":6},R("bersaglio",0,3,4),A("cerchio",2),0.8,{"buff":{"def":0.1,"dur":2},"sub":"giuramento_della_gloria","subName":"Giuramento della Gloria"},"Un canto di gloria che cura e rinforza."),
 S("paladino_giuramento_della_redenzione_1","paladino","Parola di Pace",200,"supp",{"pm":4},R("bersaglio",1,4,4),A("cerchio",1),0,{"hostile":true,"status":{"id":"debolezza","chance":60},"sub":"giuramento_della_redenzione","subName":"Giuramento della Redenzione"},"Parole calme che tolgono l'ira dal nemico."),
 S("paladino_giuramento_della_redenzione_2","paladino","Spirito Protettivo",300,"cura",{"pm":6},R("bersaglio",0,3,4),A("singolo"),1.2,{"buff":{"shield":0.2,"dur":2},"sub":"giuramento_della_redenzione","subName":"Giuramento della Redenzione"},"Cura un alleato e lo avvolge di luce."),
 S("paladino_giuramento_della_resistenza_1","paladino","Coordinazione Tattica",200,"supp",{"pt":4},R("bersaglio",0,3,4),A("cerchio",2),0,{"buff":{"atk":0.15,"def":0.1,"dur":2},"sub":"giuramento_della_resistenza","subName":"Giuramento della Resistenza"},"Dai ordini chiari e il gruppo si muove meglio."),
 S("paladino_giuramento_della_resistenza_2","paladino","Passo dell'Ombra Sacra",320,"fis",{"pt":6},R("bersaglio",2,4,4),A("singolo"),1.2,{"elem":"luce","teleport":true,"sub":"giuramento_della_resistenza","subName":"Giuramento della Resistenza"},"Scivoli alle spalle del nemico in un lampo."),
 S("paladino_giuramento_della_tempesta_di_1","paladino","Ira degli Elementi",220,"mag",{"pm":5},R("bersaglio",1,4,4),A("cerchio",1),1.1,{"elem":"fulmine","status":{"id":"paralisi","chance":20},"sub":"giuramento_della_tempesta_di","subName":"Giuramento della Tempesta Divina"},"La tempesta scarica sull'area."),
 S("paladino_giuramento_della_tempesta_di_2","paladino","Cavalcare la Tempesta",320,"fis",{"pt":6},R("bersaglio",2,4,4),A("singolo"),1.3,{"elem":"fulmine","leapTo":true,"conductive_bonus":0.25,"sub":"giuramento_della_tempesta_di","subName":"Giuramento della Tempesta Divina"},"Ti lanci sul nemico a cavallo di un fulmine."),
 S("paladino_giuramento_di_devozione_1","paladino","Lama Illuminata",200,"fis",{"pt":3},R("mischia",1,1,2),A("singolo"),1.3,{"elem":"luce","sub":"giuramento_di_devozione","subName":"Giuramento di devozione"},"La lama brilla di luce sacra."),
 S("paladino_giuramento_di_devozione_2","paladino","Punizione Protettiva",300,"supp",{"pm":6},R("se",0,0,0),A("cerchio",1),0,{"buff":{"def":0.2,"rsd":0.2,"dur":2},"cleanse":true,"sub":"giuramento_di_devozione","subName":"Giuramento di devozione"},"Una luce purifica e protegge chi ti è vicino."),
 S("paladino_giuramento_di_vendetta_1","paladino","Promessa di Rivalsa",200,"fis",{"pt":4},R("bersaglio",1,3,4),A("singolo"),0.9,{"elem":"luce","mark":{"dmgTaken":0.2,"dur":3},"sub":"giuramento_di_vendetta","subName":"Giuramento di Vendetta"},"Giuri su un nemico: subirà di più."),
 S("paladino_giuramento_di_vendetta_2","paladino","Vendicatore Implacabile",330,"fis",{"pt":7},R("mischia",1,1,2),A("singolo"),0.9,{"hits":2,"critAdd":15,"sub":"giuramento_di_vendetta","subName":"Giuramento di Vendetta"},"Due fendenti senza pietà.")
);
TAC_PASSIVES.push(
 {"id":"barbaro_cammino_del_berserker_p","job":"barbaro","name":"Rabbia Incontenibile","ap":200,"gen":true,"mulAtk":0.1,"below":0.5,"desc":"Sotto metà PF colpisci con più violenza.","sub":"cammino_del_berserker","subName":"Cammino del berserker"},
 {"id":"barbaro_cammino_del_cuore_selvaggio_p","job":"barbaro","name":"Pelle di Bestia","ap":200,"gen":true,"mulDef":0.06,"eva":4,"desc":"Il tuo spirito ti rende più resistente e sfuggente.","sub":"cammino_del_cuore_selvaggio","subName":"Cammino del Cuore Selvaggio"},
 {"id":"barbaro_cammino_del_guardiano_ancest_p","job":"barbaro","name":"Sangue degli Antenati","ap":220,"gen":true,"mulRsd":0.08,"mulDef":0.05,"desc":"Gli avi ti proteggono da colpi e magie: +5% difesa, +8% resistenza magica","sub":"cammino_del_guardiano_ancest","subName":"Cammino del Guardiano Ancestrale"},
 {"id":"barbaro_cammino_del_guerriero_totemi_p","job":"barbaro","name":"Spirito Vivo","ap":200,"gen":true,"healAdd":0.1,"mulDef":0.05,"desc":"Il totem rinforza le cure e la tua tenuta: +5% difesa, +10% cure","sub":"cammino_del_guerriero_totemi","subName":"Cammino del Guerriero Totemico"},
 {"id":"barbaro_cammino_del_vaso_fulminante_p","job":"barbaro","name":"Nervi Tesi","ap":220,"gen":true,"critAdd":8,"hit":4,"desc":"L'energia nelle vene rende i colpi più precisi: +4% precisione, +8% critico","sub":"cammino_del_vaso_fulminante","subName":"Cammino del Vaso Fulminante"},
 {"id":"barbaro_cammino_dell_albero_del_mond_p","job":"barbaro","name":"Linfa Rigogliosa","ap":220,"gen":true,"mulDef":0.08,"healAdd":0.08,"desc":"La vita dell'Albero ti rende più solido: +8% difesa, +8% cure","sub":"cammino_dell_albero_del_mond","subName":"Cammino dell'Albero del Mondo"},
 {"id":"barbaro_cammino_dell_araldo_della_te_p","job":"barbaro","name":"Anima Tempestosa","ap":220,"gen":true,"mulRsd":0.1,"desc":"La tempesta ti protegge dalla magia.","sub":"cammino_dell_araldo_della_te","subName":"Cammino dell'Araldo della Tempesta"},
 {"id":"barbaro_cammino_della_bestia_p","job":"barbaro","name":"Istinto Predatore","ap":200,"gen":true,"mulAtk":0.06,"hit":4,"desc":"Fiuti il momento giusto per colpire: +6% attacco, +4% precisione","sub":"cammino_della_bestia","subName":"Cammino della Bestia"},
 {"id":"barbaro_cammino_della_furia_sepolta_p","job":"barbaro","name":"Pelle che Non Marcisce","ap":220,"gen":true,"mulDef":0.1,"healAdd":0.08,"below":0.5,"desc":"Sotto metà PF ti reggi in piedi più a lungo: +10% difesa, +8% cure","sub":"cammino_della_furia_sepolta","subName":"Cammino della Furia Sepolta"},
 {"id":"barbaro_cammino_della_magia_selvaggi_p","job":"barbaro","name":"Scintille nel Sangue","ap":200,"gen":true,"critAdd":10,"desc":"Colpi imprevedibili: più critici.","sub":"cammino_della_magia_selvaggi","subName":"Cammino della Magia Selvaggia"},
 {"id":"barbaro_cammino_dello_zelota_p","job":"barbaro","name":"Fede Incrollabile","ap":220,"gen":true,"mulAtk":0.1,"critAdd":5,"below":0.5,"desc":"Quando sei in difficoltà la fede ti spinge avanti: +10% attacco, +5% critico","sub":"cammino_dello_zelota","subName":"Cammino dello Zelota"},
 {"id":"guerriero_arciere_arcano_p","job":"guerriero","name":"Occhio Arcano","ap":200,"gen":true,"hit":8,"desc":"Mira più precisa.","sub":"arciere_arcano","subName":"Arciere Arcano"},
 {"id":"guerriero_cacciatore_d_incubi_p","job":"guerriero","name":"Passo del Cacciatore","ap":220,"gen":true,"mulAtk":0.05,"critAdd":6,"desc":"Sai dove colpire chi ti sta dando le spalle: +5% attacco, +6% critico","sub":"cacciatore_d_incubi","subName":"Cacciatore d'Incubi"},
 {"id":"guerriero_campione_p","job":"guerriero","name":"Occhio da Campione","ap":220,"gen":true,"critAdd":12,"desc":"Più colpi critici.","sub":"campione","subName":"Campione"},
 {"id":"guerriero_cavaliere_p","job":"guerriero","name":"Saldo in Sella","ap":200,"gen":true,"mulDef":0.08,"mulRsd":0.04,"desc":"Postura salda: +8% difesa, +4% resistenza magica","sub":"cavaliere","subName":"Cavaliere"},
 {"id":"guerriero_cavaliere_del_cuore_infranto_p","job":"guerriero","name":"Dolore Domato","ap":200,"gen":true,"mulRsd":0.1,"desc":"Resisti meglio alla magia.","sub":"cavaliere_del_cuore_infranto","subName":"Cavaliere del Cuore Infranto"},
 {"id":"guerriero_cavaliere_mistico_p","job":"guerriero","name":"Scudo Mentale","ap":200,"gen":true,"mulRsd":0.08,"hit":4,"desc":"Più resistenza arcana e precisione.","sub":"cavaliere_mistico","subName":"Cavaliere Mistico"},
 {"id":"guerriero_cavaliere_runico_p","job":"guerriero","name":"Pelle di Runa","ap":220,"gen":true,"mulAtk":0.06,"mulDef":0.06,"desc":"Le rune rinforzano attacco e difesa.","sub":"cavaliere_runico","subName":"Cavaliere Runico"},
 {"id":"guerriero_duellante_p","job":"guerriero","name":"Passo da Schermidore","ap":200,"gen":true,"eva":8,"hit":4,"desc":"Schivi e colpisci con più precisione.","sub":"duellante","subName":"Duellante"},
 {"id":"guerriero_guardiano_della_piaga_p","job":"guerriero","name":"Corpo Immune","ap":200,"gen":true,"mulRsd":0.08,"mulDef":0.05,"desc":"Marcescenza e colpi ti sfiorano appena: +5% difesa, +8% resistenza magica","sub":"guardiano_della_piaga","subName":"Guardiano della Piaga"},
 {"id":"guerriero_guerriero_psionico_p","job":"guerriero","name":"Mente Aperta","ap":200,"gen":true,"eva":5,"mulRsd":0.05,"desc":"Percepisci i colpi prima che arrivino: +5% resistenza magica, +5% elusione","sub":"guerriero_psionico","subName":"Guerriero Psionico"},
 {"id":"guerriero_maestro_di_battaglia_p","job":"guerriero","name":"Studente della Guerra","ap":200,"gen":true,"hit":6,"critAdd":5,"desc":"Leggi il campo: +6% precisione, +5% critico","sub":"maestro_di_battaglia","subName":"Maestro di Battaglia"},
 {"id":"guerriero_pacificatore_p","job":"guerriero","name":"Sguardo Fermo","ap":200,"gen":true,"mulDef":0.06,"eva":4,"desc":"Fermezza che ti tiene fuori dai guai: +6% difesa, +4% elusione","sub":"pacificatore","subName":"Pacificatore"},
 {"id":"guerriero_samurai_p","job":"guerriero","name":"Spirito Instancabile","ap":220,"gen":true,"mulAtk":0.1,"below":0.5,"desc":"Sotto metà PF combatti con più ferocia.","sub":"samurai","subName":"Samurai"},
 {"id":"guerriero_spadamante_p","job":"guerriero","name":"Filo Incantato","ap":200,"gen":true,"mulAtk":0.05,"critAdd":5,"desc":"La lama canta: più forza e critici.","sub":"spadamante","subName":"Spadamante"},
 {"id":"guerriero_tiratore_p","job":"guerriero","name":"Mano Salda","ap":200,"gen":true,"hit":8,"critAdd":5,"desc":"Mira ferma: più precisione e critici.","sub":"tiratore","subName":"Tiratore"},
 {"id":"paladino_giuramento_degli_antichi_p","job":"paladino","name":"Custode dei Boschi","ap":200,"gen":true,"mulRsd":0.1,"healAdd":0.05,"desc":"Resisti meglio alla magia, e curi di più.","sub":"giuramento_degli_antichi","subName":"Giuramento degli Antichi"},
 {"id":"paladino_giuramento_dei_vigilanti_p","job":"paladino","name":"Occhio Sveglio","ap":200,"gen":true,"eva":6,"mulDef":0.05,"desc":"Nessuno ti coglie di sorpresa: +5% difesa, +6% elusione","sub":"giuramento_dei_vigilanti","subName":"Giuramento dei Vigilanti"},
 {"id":"paladino_giuramento_del_velo_p","job":"paladino","name":"Guardiano del Confine","ap":220,"gen":true,"mulDef":0.08,"mulRsd":0.05,"desc":"Sei un confine difficile da superare: +8% difesa, +5% resistenza magica","sub":"giuramento_del_velo","subName":"Giuramento del Velo"},
 {"id":"paladino_giuramento_della_conquista_p","job":"paladino","name":"Aura Dominante","ap":220,"gen":true,"mulAtk":0.06,"hit":4,"desc":"Chi ti sta davanti esita: +6% attacco, +4% precisione","sub":"giuramento_della_conquista","subName":"Giuramento della Conquista"},
 {"id":"paladino_giuramento_della_gloria_p","job":"paladino","name":"Passo Atletico","ap":200,"gen":true,"eva":6,"mulAtk":0.04,"desc":"Più agile e più incisivo: +4% attacco, +6% elusione","sub":"giuramento_della_gloria","subName":"Giuramento della Gloria"},
 {"id":"paladino_giuramento_della_redenzione_p","job":"paladino","name":"Mano Gentile","ap":200,"gen":true,"healAdd":0.12,"desc":"Una mano gentile che cura meglio.","sub":"giuramento_della_redenzione","subName":"Giuramento della Redenzione"},
 {"id":"paladino_giuramento_della_resistenza_p","job":"paladino","name":"Resistere e Colpire","ap":220,"gen":true,"mulDef":0.06,"hit":6,"desc":"Tieni la posizione e colpisci a segno: +6% difesa, +6% precisione","sub":"giuramento_della_resistenza","subName":"Giuramento della Resistenza"},
 {"id":"paladino_giuramento_della_tempesta_di_p","job":"paladino","name":"Pelle di Nube","ap":200,"gen":true,"mulRsd":0.06,"critAdd":5,"desc":"Più resistenza e qualche critico in più.","sub":"giuramento_della_tempesta_di","subName":"Giuramento della Tempesta Divina"},
 {"id":"paladino_giuramento_di_devozione_p","job":"paladino","name":"Fede Salda","ap":200,"gen":true,"mulDef":0.06,"mulRsd":0.06,"desc":"Difesa e resistenza più alte.","sub":"giuramento_di_devozione","subName":"Giuramento di devozione"},
 {"id":"paladino_giuramento_di_vendetta_p","job":"paladino","name":"Sete di Giustizia","ap":220,"gen":true,"critAdd":8,"mulAtk":0.05,"desc":"Colpi più duri e precisi: +5% attacco, +8% critico","sub":"giuramento_di_vendetta","subName":"Giuramento di Vendetta"}
);

// Specializzazioni (sottoclassi) di chierico, ranger, artificiere. Contenuti originali Mythrender.

// ---- CHIERICO ----
TAC_SKILLS.push(
 S("chierico_dominio_del_crepuscolo_1","chierico","Velo di Penombra",200,"supp",{pm:3},R("bersaglio",0,3,3),A("cerchio",1),0,{buff:{def:0.2,dur:2},sub:"dominio_del_crepuscolo",subName:"Dominio del Crepuscolo"},"Una penombra protettiva avvolge gli alleati vicini."),
 S("chierico_dominio_del_crepuscolo_2","chierico","Sipario della Sera",260,"mag",{pm:6},R("bersaglio",1,4,4),A("cerchio",1),1,{elem:"ombra",hostile:true,status:{id:"cecita",chance:40},sub:"dominio_del_crepuscolo",subName:"Dominio del Crepuscolo"},"Cala il crepuscolo sui nemici, che perdono la mira."),
 S("chierico_dominio_del_debito_1","chierico","Cambiale Divina",200,"mag",{pm:4},R("bersaglio",1,4,4),A("singolo"),1.1,{elem:"luce",hostile:true,mark:{dmgTaken:0.2,dur:2},sub:"dominio_del_debito",subName:"Dominio del Debito"},"Un obbligo luminoso: il bersaglio subisce di più."),
 S("chierico_dominio_del_debito_2","chierico","Saldo Esigibile",300,"mag",{pm:7},R("bersaglio",1,4,4),A("singolo"),1.4,{elem:"luce",hostile:true,status:{id:"silenzio",chance:30},sub:"dominio_del_debito",subName:"Dominio del Debito"},"Si riscuote il conto: danno alto e voce zittita."),
 S("chierico_dominio_del_terrore_1","chierico","Sguardo Atterrito",200,"mag",{pm:4},R("bersaglio",1,4,4),A("cerchio",1),0.8,{elem:"ombra",hostile:true,status:{id:"paura",chance:45},sub:"dominio_del_terrore",subName:"Dominio del Terrore"},"Uno sguardo gelido semina il panico."),
 S("chierico_dominio_del_terrore_2","chierico","Trono di Spavento",300,"mag",{pm:7},R("bersaglio",1,4,4),A("cono",2),1.1,{elem:"ombra",hostile:true,push:1,status:{id:"paura",chance:55},sub:"dominio_del_terrore",subName:"Dominio del Terrore"},"Un'ombra regale respinge e terrorizza."),
 S("chierico_dominio_dell_eschaton_1","chierico","Presagio Ultimo",200,"mag",{pm:4},R("bersaglio",1,4,4),A("singolo"),0.7,{elem:"ombra",hostile:true,mark:{dmgTaken:0.25,dur:2},sub:"dominio_dell_eschaton",subName:"Dominio dell'Eschaton"},"Annunci la fine di un nemico: ogni colpo pesa di più."),
 S("chierico_dominio_dell_eschaton_2","chierico","Ora Finale",320,"mag",{pm:8},R("bersaglio",1,4,4),A("singolo"),1.6,{elem:"ombra",critAdd:20,sub:"dominio_dell_eschaton",subName:"Dominio dell'Eschaton"},"Il rintocco conclusivo: colpo devastante e spesso critico."),
 S("chierico_dominio_dell_inganno_1","chierico","Doppio Illusorio",200,"supp",{pm:3},R("se",0,0,0),A("singolo"),0,{buff:{shield:0.25,dur:2},retreat:2,sub:"dominio_dell_inganno",subName:"Dominio dell'Inganno"},"Lasci un sosia e ti sposti indietro."),
 S("chierico_dominio_dell_inganno_2","chierico","Specchio Bugiardo",300,"mag",{pm:6},R("bersaglio",1,4,4),A("singolo"),1,{elem:"ombra",teleport:true,hostile:true,status:{id:"cecita",chance:35},sub:"dominio_dell_inganno",subName:"Dominio dell'Inganno"},"Ti scambi con un riflesso e compari accanto al bersaglio."),
 S("chierico_dominio_dell_ordine_1","chierico","Editto Perentorio",200,"supp",{pm:3},R("bersaglio",1,4,4),A("singolo"),0.6,{elem:"luce",hostile:true,taunt:2,sub:"dominio_dell_ordine",subName:"Dominio dell'Ordine"},"Un ordine che il nemico non riesce a ignorare."),
 S("chierico_dominio_dell_ordine_2","chierico","Legge Ferrea",300,"mag",{pm:6},R("bersaglio",1,4,4),A("singolo"),1,{elem:"luce",hostile:true,status:{id:"immobile",chance:55},sub:"dominio_dell_ordine",subName:"Dominio dell'Ordine"},"Una sentenza inchioda il bersaglio al suolo."),
 S("chierico_dominio_della_conoscenza_1","chierico","Sapere Applicato",200,"supp",{pm:4},R("bersaglio",0,3,3),A("cerchio",1),0,{buff:{atk:0.15,rsd:0.15,dur:3},sub:"dominio_della_conoscenza",subName:"Dominio della Conoscenza"},"Una nozione al momento giusto: più forza e resistenza."),
 S("chierico_dominio_della_conoscenza_2","chierico","Lettura della Mente",300,"mag",{pm:6},R("bersaglio",1,4,4),A("singolo"),1.1,{elem:"luce",never_miss:true,hostile:true,status:{id:"debolezza",chance:50},sub:"dominio_della_conoscenza",subName:"Dominio della Conoscenza"},"Prevedi la mossa e colpisci dove fa male."),
 S("chierico_dominio_della_folgore_1","chierico","Scarica Benedetta",200,"mag",{pm:4},R("bersaglio",1,4,4),A("linea",3),1.3,{elem:"fulmine",conductive_bonus:0.25,sub:"dominio_della_folgore",subName:"Dominio della Folgore"},"Una saetta sacra attraversa la linea."),
 S("chierico_dominio_della_folgore_2","chierico","Passo del Tuono",320,"mag",{pm:7},R("bersaglio",1,4,4),A("cerchio",1),1.2,{elem:"fulmine",teleport:true,hostile:true,status:{id:"paralisi",chance:20},sub:"dominio_della_folgore",subName:"Dominio della Folgore"},"Sparisci in un lampo e riappari con un boato."),
 S("chierico_dominio_della_forgia_1","chierico","Martellata Consacrata",200,"mag",{pm:4},R("mischia",1,1,2),A("singolo"),1.4,{elem:"fiamma",hostile:true,status:{id:"bruciatura",chance:30},sub:"dominio_della_forgia",subName:"Dominio della Forgia"},"Un colpo di martello rovente."),
 S("chierico_dominio_della_forgia_2","chierico","Ferro Incandescente",280,"supp",{pm:5},R("bersaglio",0,3,3),A("cerchio",1),0,{elem:"fiamma",buff:{def:0.25,atk:0.15,dur:2},sub:"dominio_della_forgia",subName:"Dominio della Forgia"},"Armi e corazze degli alleati si scaldano e reggono meglio."),
 S("chierico_dominio_della_guerra_1","chierico","Benedizione del Fronte",200,"supp",{pm:4},R("bersaglio",0,3,3),A("cerchio",1),0,{buff:{atk:0.25,dur:2},sub:"dominio_della_guerra",subName:"Dominio della Guerra"},"Gli alleati vicini attaccano con più ardore."),
 S("chierico_dominio_della_guerra_2","chierico","Colpo Guidato",300,"mag",{pm:6},R("bersaglio",1,4,4),A("singolo"),1.3,{elem:"luce",never_miss:true,critAdd:15,sub:"dominio_della_guerra",subName:"Dominio della Guerra"},"Una mano divina guida il colpo: non sbaglia."),
 S("chierico_dominio_della_liberta_ua_pla_1","chierico","Catene Spezzate",200,"supp",{pm:3},R("bersaglio",0,3,3),A("singolo"),0,{cleanse:true,status:{id:"accelerato",chance:60},sub:"dominio_della_liberta_ua_pla",subName:"Dominio della Libertà"},"Spezzi ogni impedimento e dai slancio."),
 S("chierico_dominio_della_liberta_ua_pla_2","chierico","Passo Inarrestabile",300,"supp",{pm:6},R("bersaglio",0,3,3),A("cerchio",1),0,{cleanse:true,status:{id:"accelerato",chance:80},sub:"dominio_della_liberta_ua_pla",subName:"Dominio della Libertà"},"Il gruppo si libera e corre più veloce."),
 S("chierico_dominio_della_luce_1","chierico","Lampo Protettivo",200,"supp",{pm:3},R("bersaglio",0,3,3),A("singolo"),0,{buff:{shield:0.3,dur:2},sub:"dominio_della_luce",subName:"Dominio della Luce"},"Un lampo avvolge l'alleato in uno scudo di luce."),
 S("chierico_dominio_della_luce_2","chierico","Alba Radiosa",300,"mag",{pm:7},R("bersaglio",1,4,4),A("cerchio",2),1.3,{elem:"luce",hostile:true,status:{id:"cecita",chance:30},sub:"dominio_della_luce",subName:"Dominio della Luce"},"Una luce d'alba brucia e acceca."),
 S("chierico_dominio_della_natura_1","chierico","Radici Vive",200,"mag",{pm:4},R("bersaglio",1,4,4),A("singolo"),0.9,{elem:"fisico",hostile:true,status:{id:"immobile",chance:50},sub:"dominio_della_natura",subName:"Dominio della Natura"},"Radici afferrano il bersaglio."),
 S("chierico_dominio_della_natura_2","chierico","Gelo del Ramo",280,"mag",{pm:6},R("bersaglio",1,4,4),A("cerchio",1),1.3,{elem:"gelo",hostile:true,status:{id:"congelamento",chance:25},sub:"dominio_della_natura",subName:"Dominio della Natura"},"Brina e rami ghiacciati colpiscono l'area."),
 S("chierico_dominio_della_pace_1","chierico","Legame Sereno",200,"cura",{pm:5},R("bersaglio",0,3,3),A("cerchio",1),1,{status:{id:"benedizione",chance:40},sub:"dominio_della_pace",subName:"Dominio della Pace"},"Un filo di quiete cura e unisce gli alleati."),
 S("chierico_dominio_della_pace_2","chierico","Balsamo Corale",300,"cura",{pm:8},R("bersaglio",0,3,3),A("cerchio",2),1.2,{cleanse:true,sub:"dominio_della_pace",subName:"Dominio della Pace"},"Un canto di pace rimargina e purifica."),
 S("chierico_dominio_della_tempesta_1","chierico","Collera di Nubi",200,"mag",{pm:4},R("bersaglio",1,4,4),A("singolo"),1.2,{elem:"fulmine",push:1,sub:"dominio_della_tempesta",subName:"Dominio della Tempesta"},"Una scarica ti obbedisce e spinge via il nemico."),
 S("chierico_dominio_della_tempesta_2","chierico","Maremoto",300,"mag",{pm:7},R("bersaglio",1,4,4),A("cono",2),1.3,{elem:"gelo",push:2,hostile:true,status:{id:"rallentato",chance:40},sub:"dominio_della_tempesta",subName:"Dominio della Tempesta"},"Un'onda gelida travolge e frena, spinge di 2."),
 S("chierico_dominio_della_tomba_1","chierico","Soffio Sepolcrale",200,"mag",{pm:4},R("bersaglio",1,4,4),A("singolo"),1,{elem:"ombra",hostile:true,status:{id:"debolezza",chance:45},sub:"dominio_della_tomba",subName:"Dominio della Tomba"},"Un alito di terra fredda svuota le forze."),
 S("chierico_dominio_della_tomba_2","chierico","Verso della Tomba",300,"mag",{pm:7},R("bersaglio",1,4,4),A("singolo"),1.3,{elem:"ombra",hostile:true,mark:{dmgTaken:0.3,dur:2},sub:"dominio_della_tomba",subName:"Dominio della Tomba"},"Una maledizione sussurrata: il bersaglio è condannato."),
 S("chierico_dominio_della_vita_1","chierico","Fiotto di Vita",200,"cura",{pm:4},R("bersaglio",0,3,3),A("singolo"),1.3,{status:{id:"rigenerazione",chance:70},sub:"dominio_della_vita",subName:"Dominio della Vita"},"Una cura piena che continua a lavorare."),
 S("chierico_dominio_della_vita_2","chierico","Onda Risanatrice",320,"cura",{pm:8},R("bersaglio",0,3,3),A("cerchio",2),1,{cleanse:true,sub:"dominio_della_vita",subName:"Dominio della Vita"},"Un'ondata vitale che guarisce tutti e purifica.")
);
TAC_PASSIVES.push(
 {id:"chierico_dominio_del_crepuscolo_p",job:"chierico",sub:"dominio_del_crepuscolo",subName:"Dominio del Crepuscolo",name:"Occhi di Gufo",ap:180,gen:true,eva:6,mulRsd:0.05,desc:"Nella penombra schivi meglio e resisti alla magia."},
 {id:"chierico_dominio_del_debito_p",job:"chierico",sub:"dominio_del_debito",subName:"Dominio del Debito",name:"Interesse Maturato",ap:220,gen:true,healAdd:0.1,mulMat:0.05,desc:"Le tue cure rendono qualcosa in più: +5% magia, +10% cure"},
 {id:"chierico_dominio_del_terrore_p",job:"chierico",sub:"dominio_del_terrore",subName:"Dominio del Terrore",name:"Presenza Opprimente",ap:240,gen:true,mulMat:0.08,critAdd:5,desc:"Chi ti sta davanti esita: più magia e critici."},
 {id:"chierico_dominio_dell_eschaton_p",job:"chierico",sub:"dominio_dell_eschaton",subName:"Dominio dell'Eschaton",name:"Araldo della Fine",ap:240,gen:true,critAdd:10,desc:"Il tuo sguardo cerca il punto debole."},
 {id:"chierico_dominio_dell_inganno_p",job:"chierico",sub:"dominio_dell_inganno",subName:"Dominio dell'Inganno",name:"Sorriso Falso",ap:200,gen:true,eva:8,desc:"Chi ti attacca spesso sbaglia bersaglio."},
 {id:"chierico_dominio_dell_ordine_p",job:"chierico",sub:"dominio_dell_ordine",subName:"Dominio dell'Ordine",name:"Disciplina",ap:220,gen:true,mulDef:0.08,mulRsd:0.05,desc:"Fermezza di chi segue la regola: +8% difesa, +5% resistenza magica"},
 {id:"chierico_dominio_della_conoscenza_p",job:"chierico",sub:"dominio_della_conoscenza",subName:"Dominio della Conoscenza",name:"Mente Allenata",ap:200,gen:true,hit:8,mulMat:0.05,desc:"Studio e metodo: più precisione e magia."},
 {id:"chierico_dominio_della_folgore_p",job:"chierico",sub:"dominio_della_folgore",subName:"Dominio della Folgore",name:"Pelle Elettrica",ap:220,gen:true,mulMat:0.06,eva:4,desc:"L'aria crepita intorno a te: +6% magia, +4% elusione"},
 {id:"chierico_dominio_della_forgia_p",job:"chierico",sub:"dominio_della_forgia",subName:"Dominio della Forgia",name:"Tempra di Fucina",ap:220,gen:true,mulDef:0.08,mulAtk:0.05,desc:"Il calore del metallo ti rende più solido: +5% attacco, +8% difesa"},
 {id:"chierico_dominio_della_guerra_p",job:"chierico",sub:"dominio_della_guerra",subName:"Dominio della Guerra",name:"Sacerdote d'Armi",ap:220,gen:true,hit:6,mulAtk:0.06,desc:"Addestrato al combattimento: più precisione e forza."},
 {id:"chierico_dominio_della_liberta_ua_pla_p",job:"chierico",sub:"dominio_della_liberta_ua_pla",subName:"Dominio della Libertà",name:"Grazia Sgombra",ap:200,gen:true,eva:5,mulRsd:0.05,desc:"Nessuna presa ti trattiene a lungo: +5% resistenza magica, +5% elusione"},
 {id:"chierico_dominio_della_luce_p",job:"chierico",sub:"dominio_della_luce",subName:"Dominio della Luce",name:"Fiamma Interiore",ap:220,gen:true,mulMat:0.08,desc:"La luce che porti amplifica la magia."},
 {id:"chierico_dominio_della_natura_p",job:"chierico",sub:"dominio_della_natura",subName:"Dominio della Natura",name:"Corteccia Santa",ap:220,gen:true,mulRsd:0.08,healAdd:0.05,desc:"Pelle dura e cure più ricche: +8% resistenza magica, +5% cure"},
 {id:"chierico_dominio_della_pace_p",job:"chierico",sub:"dominio_della_pace",subName:"Dominio della Pace",name:"Cuore Quieto",ap:220,gen:true,healAdd:0.12,desc:"Le tue cure scorrono più generose."},
 {id:"chierico_dominio_della_tempesta_p",job:"chierico",sub:"dominio_della_tempesta",subName:"Dominio della Tempesta",name:"Occhio del Ciclone",ap:220,gen:true,mulMat:0.06,mulAtk:0.04,desc:"La furia del cielo ti rafforza: +4% attacco, +6% magia"},
 {id:"chierico_dominio_della_tomba_p",job:"chierico",sub:"dominio_della_tomba",subName:"Dominio della Tomba",name:"Ostinazione Funebre",ap:220,gen:true,mulDef:0.08,below:0.5,desc:"Quando sei ferito resisti più a lungo."},
 {id:"chierico_dominio_della_vita_p",job:"chierico",sub:"dominio_della_vita",subName:"Dominio della Vita",name:"Guaritore Benedetto",ap:240,gen:true,healAdd:0.15,desc:"Le tue cure sono al massimo dell'efficacia."}
);

// ---- RANGER ----
TAC_SKILLS.push(
 S("ranger_arciere_delle_ombre_1","ranger","Freccia Velata",200,"dist",{pt:3},R("arco",2,5,5),A("singolo"),1.1,{elem:"ombra",backBonus:0.3,req:"arco",sub:"arciere_delle_ombre",subName:"Arciere delle Ombre"},"Una freccia scura che punisce chi dà le spalle."),
 S("ranger_arciere_delle_ombre_2","ranger","Pioggia d'Ombra",300,"dist",{pt:6},R("arco",2,5,5),A("cerchio",1),1,{elem:"ombra",req:"arco",hostile:true,status:{id:"cecita",chance:40},sub:"arciere_delle_ombre",subName:"Arciere delle Ombre"},"Frecce nere ricadono e accecano."),
 S("ranger_cacciatore_1","ranger","Preda Designata",200,"dist",{pt:3},R("bersaglio",2,5,5),A("singolo"),0.9,{elem:"fisico",mark:{dmgTaken:0.2,dur:2},hostile:true,sub:"cacciatore",subName:"Cacciatore"},"Scegli il bersaglio: da ora subisce di più."),
 S("ranger_cacciatore_2","ranger","Colpo alla Preda",300,"dist",{pt:6},R("bersaglio",2,5,5),A("singolo"),0.8,{elem:"fisico",hits:2,sub:"cacciatore",subName:"Cacciatore"},"Due tiri rapidi sullo stesso nemico."),
 S("ranger_cacciatore_delle_tenebre_1","ranger","Agguato Tenebroso",200,"dist",{pt:4},R("bersaglio",2,5,5),A("singolo"),1.3,{elem:"ombra",ignoreFacing:true,backBonus:0.3,sub:"cacciatore_delle_tenebre",subName:"Cacciatore delle Tenebre"},"Colpisci dal buio senza essere previsto."),
 S("ranger_cacciatore_delle_tenebre_2","ranger","Passo del Terrore",300,"dist",{pt:6},R("bersaglio",2,5,5),A("singolo"),1,{elem:"ombra",retreat:2,hostile:true,status:{id:"paura",chance:40},sub:"cacciatore_delle_tenebre",subName:"Cacciatore delle Tenebre"},"Tiri e ti ritiri tra le ombre, spaventando."),
 S("ranger_cacciatore_di_mostri_1","ranger","Dardo Spezzamagia",200,"dist",{pt:4},R("bersaglio",2,5,5),A("singolo"),1,{elem:"fisico",hostile:true,status:{id:"silenzio",chance:50},sub:"cacciatore_di_mostri",subName:"Cacciatore di Mostri"},"Un dardo che interrompe l'incantatore."),
 S("ranger_cacciatore_di_mostri_2","ranger","Contrattacco dell'Uccisore",320,"dist",{pt:7},R("bersaglio",2,5,5),A("singolo"),1.5,{elem:"fisico",never_miss:true,critAdd:20,sub:"cacciatore_di_mostri",subName:"Cacciatore di Mostri"},"Un colpo preciso contro la bestia più grossa."),
 S("ranger_conclave_del_sentiero_infest_1","ranger","Freccia Consacrata",200,"dist",{pt:3},R("bersaglio",2,5,5),A("singolo"),1.2,{elem:"luce",sub:"conclave_del_sentiero_infest",subName:"Conclave del Sentiero Infestato"},"Una freccia benedetta che brucia i non morti."),
 S("ranger_conclave_del_sentiero_infest_2","ranger","Ultima Quiete",300,"dist",{pt:7},R("bersaglio",2,5,5),A("linea",3),1.3,{elem:"luce",hostile:true,status:{id:"paura",chance:30},sub:"conclave_del_sentiero_infest",subName:"Conclave del Sentiero Infestato"},"Un dardo di luce attraversa la fila di nemici."),
 S("ranger_custode_degli_sciami_1","ranger","Sciame Pungente",200,"dist",{pt:4},R("bersaglio",2,5,5),A("cerchio",1),0.9,{elem:"fisico",hostile:true,status:{id:"veleno",chance:40},sub:"custode_degli_sciami",subName:"Custode degli Sciami"},"Una nube di insetti punge e avvelena."),
 S("ranger_custode_degli_sciami_2","ranger","Marea di Ali",300,"dist",{pt:7},R("bersaglio",2,5,5),A("cerchio",2),1,{elem:"fisico",push:1,hostile:true,status:{id:"rallentato",chance:40},sub:"custode_degli_sciami",subName:"Custode degli Sciami"},"Lo sciame travolge e rallenta, spinge di 1."),
 S("ranger_signore_delle_bestie_1","ranger","Richiamo del Compagno",200,"dist",{pt:4},R("bersaglio",2,5,5),A("singolo"),0.8,{elem:"fisico",hits:2,sub:"signore_delle_bestie",subName:"Signore delle Bestie"},"Tu e la tua bestia colpite insieme."),
 S("ranger_signore_delle_bestie_2","ranger","Furia Bestiale",320,"dist",{pt:7},R("bersaglio",2,5,5),A("singolo"),0.6,{elem:"fisico",hits:3,hostile:true,status:{id:"sanguinamento",chance:30},sub:"signore_delle_bestie",subName:"Signore delle Bestie"},"Il compagno si scatena in tre assalti."),
 S("ranger_traghettatore_1","ranger","Passo tra i Luoghi",200,"dist",{pt:4},R("bersaglio",2,5,5),A("singolo"),0.9,{elem:"fisico",teleport:true,sub:"traghettatore",subName:"Traghettatore"},"Ti sposti in un battito e tiri."),
 S("ranger_traghettatore_2","ranger","Traghetto",280,"supp",{pt:5},R("bersaglio",0,3,3),A("cerchio",1),0,{teleport:true,status:{id:"accelerato",chance:70},sub:"traghettatore",subName:"Traghettatore"},"Porti con te chi ti sta accanto, più veloce."),
 S("ranger_viandante_degli_orizzonti_1","ranger","Colpo Distante",200,"dist",{pt:4},R("bersaglio",2,5,5),A("singolo"),1.1,{elem:"fisico",teleport:true,noLos:true,sub:"viandante_degli_orizzonti",subName:"Viandante degli Orizzonti"},"Compari oltre l'ostacolo e colpisci."),
 S("ranger_viandante_degli_orizzonti_2","ranger","Passo Etereo",280,"supp",{pt:5},R("se",0,0,0),A("singolo"),0,{retreat:3,buff:{shield:0.3,dur:2},sub:"viandante_degli_orizzonti",subName:"Viandante degli Orizzonti"},"Scivoli lontano in forma eterea, protetto."),
 S("ranger_viandante_fatato_1","ranger","Dardo Fatato",200,"dist",{pt:3},R("bersaglio",2,5,5),A("singolo"),1,{elem:"luce",hostile:true,status:{id:"cecita",chance:35},sub:"viandante_fatato",subName:"Viandante Fatato"},"Un dardo scintillante confonde la vista."),
 S("ranger_viandante_fatato_2","ranger","Velo Incantato",280,"supp",{pt:5},R("bersaglio",0,3,3),A("cerchio",1),0,{buff:{rsd:0.2,dur:2},status:{id:"benedizione",chance:80},sub:"viandante_fatato",subName:"Viandante Fatato"},"Un velo fatato protegge gli alleati.")
);
TAC_PASSIVES.push(
 {id:"ranger_arciere_delle_ombre_p",job:"ranger",sub:"arciere_delle_ombre",subName:"Arciere delle Ombre",name:"Passo Silente",ap:200,gen:true,critAdd:8,eva:3,desc:"Mossa leggera e colpi più mirati: +3% elusione, +8% critico"},
 {id:"ranger_cacciatore_p",job:"ranger",sub:"cacciatore",subName:"Cacciatore",name:"Occhio da Cacciatore",ap:200,gen:true,mulAtk:0.06,hit:4,desc:"Più forza e precisione sulla preda."},
 {id:"ranger_cacciatore_delle_tenebre_p",job:"ranger",sub:"cacciatore_delle_tenebre",subName:"Cacciatore delle Tenebre",name:"Nervi d'Ombra",ap:220,gen:true,eva:6,critAdd:5,desc:"Muovi come un'ombra e colpisci più duro: +6% elusione, +5% critico"},
 {id:"ranger_cacciatore_di_mostri_p",job:"ranger",sub:"cacciatore_di_mostri",subName:"Cacciatore di Mostri",name:"Difesa Soprannaturale",ap:220,gen:true,mulRsd:0.1,desc:"Reggi meglio gli incantesimi."},
 {id:"ranger_conclave_del_sentiero_infest_p",job:"ranger",sub:"conclave_del_sentiero_infest",subName:"Conclave del Sentiero Infestato",name:"Passo tra le Tombe",ap:200,gen:true,mulAtk:0.05,mulRsd:0.05,desc:"Il cammino dei morti non ti spaventa: +5% attacco, +5% resistenza magica"},
 {id:"ranger_custode_degli_sciami_p",job:"ranger",sub:"custode_degli_sciami",subName:"Custode degli Sciami",name:"Ronzio Protettivo",ap:200,gen:true,eva:6,desc:"Lo sciame disturba chi ti colpisce."},
 {id:"ranger_signore_delle_bestie_p",job:"ranger",sub:"signore_delle_bestie",subName:"Signore delle Bestie",name:"Legame Esemplare",ap:220,gen:true,mulAtk:0.08,desc:"Il legame con la bestia ti dà vigore."},
 {id:"ranger_traghettatore_p",job:"ranger",sub:"traghettatore",subName:"Traghettatore",name:"Rotta Sicura",ap:200,gen:true,eva:5,hit:4,desc:"Conosci sempre la via più corta: +4% precisione, +5% elusione"},
 {id:"ranger_viandante_degli_orizzonti_p",job:"ranger",sub:"viandante_degli_orizzonti",subName:"Viandante degli Orizzonti",name:"Difesa Spettrale",ap:220,gen:true,eva:8,desc:"Metà del colpo ti attraversa."},
 {id:"ranger_viandante_fatato_p",job:"ranger",sub:"viandante_fatato",subName:"Viandante Fatato",name:"Benedizione Fatata",ap:200,gen:true,mulAtk:0.04,eva:4,desc:"Il Piccolo Popolo ti sorride: +4% attacco, +4% elusione"}
);

// ---- ARTIFICIERE ----
TAC_SKILLS.push(
 S("artificiere_alchimista_1","artificiere","Elisir di Prova",200,"cura",{pm:4},R("bersaglio",0,3,3),A("singolo"),1,{status:{id:"rigenerazione",chance:70},sub:"alchimista",subName:"Alchimista"},"Un elisir che cura e continua a curare."),
 S("artificiere_alchimista_2","artificiere","Fiala Corrosiva",300,"mag",{pm:6},R("bersaglio",1,4,4),A("cerchio",1),1,{elem:"fisico",hostile:true,status:{id:"veleno",chance:55},sub:"alchimista",subName:"Alchimista"},"Una fiala che esplode in vapori velenosi."),
 S("artificiere_armaiolo_1","artificiere","Guanto Arcano",200,"mag",{pm:4},R("mischia",1,1,2),A("singolo"),1.4,{elem:"fulmine",sub:"armaiolo",subName:"Armaiolo"},"Un pugno corazzato carico di scintille."),
 S("artificiere_armaiolo_2","artificiere","Assetto di Guardia",300,"supp",{pm:5},R("se",0,0,0),A("singolo"),0,{taunt:2,buff:{def:0.3,dur:2},sub:"armaiolo",subName:"Armaiolo"},"L'armatura si irrigidisce e attira i colpi."),
 S("artificiere_artigliere_1","artificiere","Cannone a Rune",200,"mag",{pm:4},R("bersaglio",1,4,4),A("singolo"),1.3,{elem:"fiamma",sub:"artigliere",subName:"Artigliere"},"Il tuo piccolo cannone sputa fuoco."),
 S("artificiere_artigliere_2","artificiere","Cannone a Carica",320,"mag",{pm:8},R("bersaglio",1,4,4),A("cerchio",1),1.4,{elem:"fiamma",hostile:true,status:{id:"bruciatura",chance:40},sub:"artigliere",subName:"Artigliere"},"Una carica pesante esplode sul bersaglio."),
 S("artificiere_cartografo_1","artificiere","Tracciare la Rotta",200,"supp",{pm:4},R("bersaglio",0,3,3),A("cerchio",1),0,{status:{id:"accelerato",chance:80},sub:"cartografo",subName:"Cartografo"},"Una mappa segna la via e accelera gli alleati."),
 S("artificiere_cartografo_2","artificiere","Mappa Precisa",300,"supp",{pm:6},R("bersaglio",0,3,3),A("cerchio",2),0,{buff:{atk:0.2,rsd:0.1,dur:3},sub:"cartografo",subName:"Cartografo"},"Il campo è chiaro: tutti colpiscono meglio."),
 S("artificiere_fabbro_di_battaglia_1","artificiere","Difensore d'Acciaio",200,"supp",{pm:4},R("bersaglio",0,3,3),A("singolo"),0,{taunt:2,buff:{shield:0.3,dur:2},sub:"fabbro_di_battaglia",subName:"Fabbro di Battaglia"},"Il tuo costrutto si pone avanti e regge i colpi."),
 S("artificiere_fabbro_di_battaglia_2","artificiere","Colpo Meccanico",300,"mag",{pm:6},R("mischia",1,1,2),A("singolo"),1.5,{elem:"fisico",push:1,sub:"fabbro_di_battaglia",subName:"Fabbro di Battaglia"},"Il costrutto picchia e spinge il nemico.")
);
TAC_PASSIVES.push(
 {id:"artificiere_alchimista_p",job:"artificiere",sub:"alchimista",subName:"Alchimista",name:"Mano Alchemica",ap:200,gen:true,healAdd:0.1,mulMat:0.05,desc:"Dosi precise: cure e magia migliori."},
 {id:"artificiere_armaiolo_p",job:"artificiere",sub:"armaiolo",subName:"Armaiolo",name:"Armatura Arcana",ap:220,gen:true,mulDef:0.1,desc:"La corazza rende più difficile ferirti."},
 {id:"artificiere_artigliere_p",job:"artificiere",sub:"artigliere",subName:"Artigliere",name:"Calibro Maggiore",ap:220,gen:true,mulMat:0.08,desc:"Congegni potenziati: più magia."},
 {id:"artificiere_cartografo_p",job:"artificiere",sub:"cartografo",subName:"Cartografo",name:"Occhio da Cartografo",ap:200,gen:true,hit:8,eva:3,desc:"Misure esatte: +8% precisione, +3% elusione"},
 {id:"artificiere_fabbro_di_battaglia_p",job:"artificiere",sub:"fabbro_di_battaglia",subName:"Fabbro di Battaglia",name:"Officina Mobile",ap:220,gen:true,mulDef:0.08,mulAtk:0.04,desc:"Ferro e ingegno: più difesa e forza."}
);

// Specializzazioni sottoclassi: ladro, mago, warlock (originali Mythrender)
TAC_SKILLS.push(
 S("ladro_assassino_1","ladro","Colpo Prima dell'Alba",200,"fis",{pt:3},R("mischia",1,1,2),A("singolo"),1.3,{"backBonus":0.4,"critAdd":15,"sub":"assassino","subName":"Assassino"},"Colpisce alle spalle con un fendente preciso."),
 S("ladro_assassino_2","ladro","Sentenza Muta",300,"fis",{pt:6},R("mischia",1,1,2),A("singolo"),1.5,{"backBonus":0.5,"status":{"id":"sanguinamento","chance":60},"sub":"assassino","subName":"Assassino"},"Lama affilata alla schiena, ferita che sanguina."),
 S("ladro_corsaro_1","ladro","Salto d'Abbordaggio",200,"fis",{pt:3},R("bersaglio",2,4,4),A("singolo"),1.2,{"leapTo":true,"sub":"corsaro","subName":"Corsaro"},"Ti lanci sul bersaglio e lo colpisci."),
 S("ladro_corsaro_2","ladro","Raffica di Lama Corta",300,"fis",{pt:5},R("mischia",1,1,2),A("singolo"),0.6,{"hits":3,"sub":"corsaro","subName":"Corsaro"},"Tre fendenti rapidi in una sola mossa."),
 S("ladro_danzatore_d_ombra_1","ladro","Passo d'Ombra",200,"fis",{pt:3},R("bersaglio",1,4,4),A("singolo"),1,{"elem":"ombra","teleport":true,"sub":"danzatore_d_ombra","subName":"Danzatore d'Ombra"},"Ti sposti da un'ombra all'altra e colpisci."),
 S("ladro_danzatore_d_ombra_2","ladro","Danza Senz'Ombra",320,"fis",{pt:6},R("mischia",1,1,2),A("cerchio",1),1.1,{"elem":"ombra","status":{"id":"cecita","chance":40},"sub":"danzatore_d_ombra","subName":"Danzatore d'Ombra"},"Un giro di lame nel buio che acceca chi ti sta intorno."),
 S("ladro_devoto_velato_1","ladro","Lama Consacrata",200,"fis",{pt:3},R("mischia",1,1,2),A("singolo"),1.2,{"elem":"luce","critAdd":10,"sub":"devoto_velato","subName":"Devoto Velato"},"Un fendente benedetto che brilla un attimo."),
 S("ladro_devoto_velato_2","ladro","Mani Discrete",280,"supp",{pt:5},R("bersaglio",0,2,4),A("singolo"),0,{"cleanse":true,"buff":{"rsd":0.2,"dur":2},"sub":"devoto_velato","subName":"Devoto Velato"},"Un gesto rapido: toglie i mali e rinforza la volontà."),
 S("ladro_esploratore_1","ladro","Schermaglia",200,"dist",{pt:3},R("bersaglio",2,4,4),A("singolo"),1.1,{"retreat":2,"sub":"esploratore","subName":"Esploratore"},"Colpisci e ti sganci di due passi."),
 S("ladro_esploratore_2","ladro","Imboscata dal Sottobosco",300,"dist",{pt:6},R("bersaglio",1,5,4),A("singolo"),1.4,{"ignoreFacing":true,"backBonus":0.3,"sub":"esploratore","subName":"Esploratore"},"Un colpo da dove nessuno guarda."),
 S("ladro_fantasma_1","ladro","Lamento della Tomba",200,"dist",{pt:3},R("bersaglio",1,3,4),A("singolo"),1.1,{"elem":"ombra","status":{"id":"paura","chance":35},"sub":"fantasma","subName":"Fantasma"},"Un grido dall'oltretomba che gela il sangue."),
 S("ladro_fantasma_2","ladro","Pegno dei Defunti",320,"dist",{pt:6},R("bersaglio",1,4,4),A("cerchio",1),1,{"elem":"ombra","mark":{"dmgTaken":0.2,"dur":2},"sub":"fantasma","subName":"Fantasma"},"I morti reclamano chi è segnato: subisce di più."),
 S("ladro_furfante_1","ladro","Mani Svelte",200,"fis",{pt:2},R("mischia",1,1,2),A("singolo"),0.65,{"hits":2,"sub":"furfante","subName":"Furfante"},"Due colpi di pugnale prima che reagiscano."),
 S("ladro_furfante_2","ladro","Furtività Suprema",300,"fis",{pt:6},R("mischia",1,1,2),A("singolo"),1.4,{"never_miss":true,"backBonus":0.6,"sub":"furfante","subName":"Furfante"},"Un colpo che non sbaglia, da dietro."),
 S("ladro_gilda_dei_passi_nella_nebbia_1","ladro","Salto di Foschia",200,"fis",{pt:3},R("bersaglio",1,3,4),A("singolo"),0.9,{"elem":"gelo","teleport":true,"status":{"id":"cecita","chance":30},"sub":"gilda_dei_passi_nella_nebbia","subName":"Gilda dei Passi nella Nebbia"},"Sparisci in un velo umido e ricompari addosso."),
 S("ladro_gilda_dei_passi_nella_nebbia_2","ladro","L'Ultimo Furto",320,"fis",{pt:6},R("mischia",1,1,2),A("singolo"),1.3,{"status":{"id":"fragilita","chance":60},"sub":"gilda_dei_passi_nella_nebbia","subName":"Gilda dei Passi nella Nebbia"},"Un colpo finale che lascia il bersaglio senza difese."),
 S("ladro_indagatore_1","ladro","Occhio ai Dettagli",200,"dist",{pt:3},R("bersaglio",1,4,4),A("singolo"),0.9,{"mark":{"dmgTaken":0.2,"dur":2},"sub":"indagatore","subName":"Indagatore"},"Scopri il punto debole e lo segni."),
 S("ladro_indagatore_2","ladro","Colpo Intuitivo",300,"fis",{pt:5},R("mischia",1,1,2),A("singolo"),1.5,{"never_miss":true,"critAdd":20,"sub":"indagatore","subName":"Indagatore"},"Leggi la mossa avversaria e non manchi."),
 S("ladro_lama_spirituale_1","ladro","Lame di Pensiero",200,"dist",{pt:3},R("bersaglio",1,3,4),A("singolo"),1.2,{"elem":"luce","never_miss":true,"sub":"lama_spirituale","subName":"Lama Spirituale"},"Lame di luce mentale che non mancano."),
 S("ladro_lama_spirituale_2","ladro","Voce Mentale",320,"dist",{pt:6},R("bersaglio",1,4,4),A("cerchio",1),1,{"elem":"luce","status":{"id":"paura","chance":40},"sub":"lama_spirituale","subName":"Lama Spirituale"},"Una voce nella testa che semina panico."),
 S("ladro_mistificatore_arcano_1","ladro","Mano di Scintille",200,"dist",{pt:3},R("bersaglio",1,4,4),A("singolo"),1.2,{"elem":"fulmine","status":{"id":"paralisi","chance":20},"sub":"mistificatore_arcano","subName":"Mistificatore Arcano"},"Una mano di scintille colpisce a distanza."),
 S("ladro_mistificatore_arcano_2","ladro","Imboscata Magica",320,"dist",{pt:6},R("bersaglio",1,4,4),A("cerchio",1),1.1,{"elem":"fiamma","status":{"id":"bruciatura","chance":50},"sub":"mistificatore_arcano","subName":"Mistificatore Arcano"},"Un incantesimo lanciato a sorpresa dall'ombra."),
 S("ladro_pianificatore_1","ladro","Mossa Calcolata",200,"supp",{pt:3},R("bersaglio",0,3,4),A("cerchio",1),0,{"buff":{"atk":0.2,"dur":2},"sub":"pianificatore","subName":"Pianificatore"},"Dai gli ordini giusti: gli alleati vicini colpiscono meglio."),
 S("ladro_pianificatore_2","ladro","Fuorviare",280,"supp",{pt:5},R("bersaglio",1,4,4),A("singolo"),0.9,{"hostile":true,"status":{"id":"debolezza","chance":60},"sub":"pianificatore","subName":"Pianificatore"},"Il nemico segue il bersaglio sbagliato e si indebolisce."),
 S("ladro_spadaccino_1","ladro","Affondo Elegante",200,"fis",{pt:3},R("mischia",1,1,2),A("singolo"),1.3,{"push":1,"sub":"spadaccino","subName":"Spadaccino"},"Un affondo preciso che spinge indietro."),
 S("ladro_spadaccino_2","ladro","Spavalderia",320,"fis",{pt:6},R("mischia",1,1,2),A("singolo"),1.2,{"taunt":2,"status":{"id":"debolezza","chance":50},"sub":"spadaccino","subName":"Spadaccino"},"Una sfida beffarda: il nemico ti insegue, più debole."),
 S("mago_abiuratore_1","mago","Sigillo Respingente",200,"supp",{pm:4},R("bersaglio",0,3,4),A("singolo"),0,{"buff":{"shield":0.3,"rsd":0.2,"dur":2},"sub":"abiuratore","subName":"Abiuratore"},"Un sigillo che protegge un alleato da magie e colpi."),
 S("mago_abiuratore_2","mago","Abiura Violenta",320,"mag",{pm:7},R("bersaglio",1,4,4),A("cerchio",1),1.2,{"elem":"luce","status":{"id":"silenzio","chance":40},"sub":"abiuratore","subName":"Abiuratore"},"Un'onda che zittisce."),
 S("mago_cantore_della_lama_1","mago","Melodia della Lama",200,"mag",{pm:3},R("mischia",1,1,2),A("singolo"),1.4,{"elem":"gelo","sub":"cantore_della_lama","subName":"Cantore della Lama"},"Una lama intonata colpisce e canta."),
 S("mago_cantore_della_lama_2","mago","Canzone di Difesa",280,"supp",{pm:5},R("se",0,0,0),A("singolo"),0,{"buff":{"def":0.3,"shield":0.2,"dur":2},"sub":"cantore_della_lama","subName":"Cantore della Lama"},"Un canto che avvolge e protegge chi lo intona."),
 S("mago_divinatore_1","mago","Presagio Fatale",200,"mag",{pm:4},R("bersaglio",1,5,4),A("singolo"),1.1,{"elem":"luce","never_miss":true,"mark":{"dmgTaken":0.2,"dur":2},"sub":"divinatore","subName":"Divinatore"},"Hai visto il colpo prima: non può mancare."),
 S("mago_divinatore_2","mago","Terzo Occhio",320,"mag",{pm:7},R("bersaglio",1,6,4),A("cerchio",1),1.3,{"elem":"luce","noLos":true,"ignoreFacing":true,"critAdd":25,"sub":"divinatore","subName":"Divinatore"},"Vedi oltre gli ostacoli e colpisci i punti scoperti."),
 S("mago_illusionista_1","mago","Immagine Ingannevole",200,"mag",{pm:3},R("bersaglio",1,4,4),A("singolo"),0.9,{"elem":"ombra","status":{"id":"paura","chance":40},"sub":"illusionista","subName":"Illusionista"},"Un'immagine terrificante che il bersaglio crede vera."),
 S("mago_illusionista_2","mago","Illusione Concreta",320,"mag",{pm:7},R("bersaglio",1,4,4),A("cerchio",1),1.3,{"elem":"ombra","status":{"id":"cecita","chance":45},"sub":"illusionista","subName":"Illusionista"},"Un miraggio così reale che fa male."),
 S("mago_invocatore_1","mago","Sfera Modellata",200,"mag",{pm:5},R("bersaglio",1,4,4),A("cerchio",2),1.3,{"elem":"fiamma","status":{"id":"bruciatura","chance":30},"sub":"invocatore","subName":"Invocatore"},"Una sfera di fuoco modellata per risparmiare gli amici."),
 S("mago_invocatore_2","mago","Invocazione Potente",350,"mag",{pm:9},R("bersaglio",1,4,4),A("cerchio",2),1.8,{"elem":"fiamma","sub":"invocatore","subName":"Invocatore"},"Il tuo colpo più devastante a grande raggio."),
 S("mago_magia_della_guerra_1","mago","Deviazione Arcana",200,"supp",{pm:3},R("se",0,0,0),A("singolo"),0,{"buff":{"shield":0.3,"rsd":0.2,"dur":2},"sub":"magia_della_guerra","subName":"Magia della Guerra"},"Intessi uno scudo di magia che assorbe il colpo."),
 S("mago_magia_della_guerra_2","mago","Impulso di Potere",300,"mag",{pm:6},R("bersaglio",1,4,4),A("singolo"),1.6,{"elem":"fulmine","push":1,"sub":"magia_della_guerra","subName":"Magia della Guerra"},"Una scarica che colpisce forte e spinge via."),
 S("mago_ordine_degli_scribi_1","mago","Calamo Incantato",200,"mag",{pm:3},R("bersaglio",1,4,4),A("singolo"),1.2,{"elem":"ombra","status":{"id":"rallentato","chance":35},"sub":"ordine_degli_scribi","subName":"Ordine degli Scribi"},"Inchiostro vivo che appesantisce i movimenti."),
 S("mago_ordine_degli_scribi_2","mago","Pagina Risvegliata",320,"mag",{pm:7},R("bersaglio",1,4,4),A("cerchio",1),1.1,{"elem":"luce","mark":{"dmgTaken":0.25,"dur":2},"sub":"ordine_degli_scribi","subName":"Ordine degli Scribi"},"Una pagina si apre e segna i nemici."),
 S("mago_scuola_dell_ammaliamento_1","mago","Sguardo Ipnotico",200,"supp",{pm:4},R("bersaglio",1,3,4),A("singolo"),0.6,{"elem":"luce","hostile":true,"status":{"id":"paralisi","chance":40},"sub":"scuola_dell_ammaliamento","subName":"Scuola dell'Ammaliamento"},"Uno sguardo che incanta e blocca."),
 S("mago_scuola_dell_ammaliamento_2","mago","Fascino Istintivo",320,"supp",{pm:7},R("bersaglio",1,4,4),A("cerchio",1),0.8,{"elem":"luce","hostile":true,"status":{"id":"debolezza","chance":70},"sub":"scuola_dell_ammaliamento","subName":"Scuola dell'Ammaliamento"},"Il tuo fascino spegne la voglia di combattere."),
 S("mago_scuola_dell_evocazione_1","mago","Varco Rapido",200,"mag",{pm:4},R("bersaglio",1,4,4),A("singolo"),0.8,{"elem":"luce","teleport":true,"sub":"scuola_dell_evocazione","subName":"Scuola dell'Evocazione"},"Ti fai strada tra due punti e colpisci all'arrivo."),
 S("mago_scuola_dell_evocazione_2","mago","Carica dell'Evocato",320,"mag",{pm:7},R("bersaglio",1,5,4),A("linea",3),1.4,{"elem":"fulmine","sub":"scuola_dell_evocazione","subName":"Scuola dell'Evocazione"},"Una creatura evocata carica in linea retta."),
 S("mago_scuola_della_necromanzia_1","mago","Mietitura Putrida",200,"mag",{pm:4},R("bersaglio",1,4,4),A("cerchio",1),1.1,{"elem":"ombra","status":{"id":"veleno","chance":40},"sub":"scuola_della_necromanzia","subName":"Scuola della Necromanzia"},"Un'ondata di decomposizione sui nemici vicini."),
 S("mago_scuola_della_necromanzia_2","mago","Schiera di Ossa",320,"mag",{pm:7},R("bersaglio",1,3,4),A("cono",2),1.3,{"elem":"ombra","status":{"id":"paura","chance":40},"sub":"scuola_della_necromanzia","subName":"Scuola della Necromanzia"},"Scheletri e lamenti si sollevano in ventaglio."),
 S("mago_scuola_della_trasmutazione_1","mago","Lega Rinforzata",200,"supp",{pm:4},R("bersaglio",0,3,4),A("singolo"),0,{"buff":{"atk":0.2,"def":0.15,"dur":2},"sub":"scuola_della_trasmutazione","subName":"Scuola della Trasmutazione"},"Rendi più resistente e forte l'equipaggiamento di un alleato."),
 S("mago_scuola_della_trasmutazione_2","mago","Torpore di Roccia",320,"mag",{pm:7},R("bersaglio",1,4,4),A("singolo"),1.2,{"hostile":true,"status":{"id":"immobile","chance":40},"sub":"scuola_della_trasmutazione","subName":"Scuola della Trasmutazione"},"Il bersaglio si irrigidisce come pietra."),
 S("mago_tradizione_della_conoscenza__1","mago","Prezzo del Sapere",200,"mag",{pm:5},R("bersaglio",1,4,4),A("singolo"),1.5,{"elem":"ombra","status":{"id":"sanguinamento","chance":35},"sub":"tradizione_della_conoscenza_","subName":"Tradizione della Conoscenza Proibita"},"Un sapere proibito che costa caro al bersaglio."),
 S("mago_tradizione_della_conoscenza__2","mago","Verità Insopportabile",330,"mag",{pm:8},R("bersaglio",1,4,4),A("singolo"),1.2,{"elem":"ombra","never_miss":true,"status":{"id":"silenzio","chance":60},"sub":"tradizione_della_conoscenza_","subName":"Tradizione della Conoscenza Proibita"},"Una verità che toglie la parola."),
 S("warlock_il_genio_1","warlock","Recipiente del Genio",200,"mag",{pm:4},R("bersaglio",1,4,4),A("singolo"),1.3,{"elem":"fiamma","status":{"id":"bruciatura","chance":35},"sub":"il_genio","subName":"Il Genio"},"Il genio nel recipiente scaglia una vampata."),
 S("warlock_il_genio_2","warlock","Desiderio Limitato",300,"supp",{pm:6},R("bersaglio",0,3,4),A("cerchio",1),0,{"buff":{"atk":0.2,"def":0.2,"dur":2},"sub":"il_genio","subName":"Il Genio"},"Un desiderio piccolo ma utile esaudito agli alleati."),
 S("warlock_l_insondabile_1","warlock","Bracci dal Fondo",200,"mag",{pm:4},R("bersaglio",1,4,4),A("cerchio",1),1,{"elem":"gelo","status":{"id":"immobile","chance":35},"sub":"l_insondabile","subName":"L'Insondabile"},"Tentacoli neri afferrano e trattengono."),
 S("warlock_l_insondabile_2","warlock","Immersione Insondabile",330,"mag",{pm:8},R("bersaglio",2,5,4),A("cerchio",1),1.3,{"elem":"gelo","teleport":true,"sub":"l_insondabile","subName":"L'Insondabile"},"Ti inabissi e riemergi tra i nemici."),
 S("warlock_la_lama_occulta_1","warlock","Maledizione della Lama",200,"mag",{pm:3},R("bersaglio",1,4,4),A("singolo"),0.9,{"elem":"ombra","mark":{"dmgTaken":0.25,"dur":2},"sub":"la_lama_occulta","subName":"La Lama Occulta"},"Segni il bersaglio con una maledizione di lama."),
 S("warlock_la_lama_occulta_2","warlock","Spettro Maledetto",320,"mag",{pm:6},R("bersaglio",1,3,4),A("singolo"),1.5,{"elem":"ombra","status":{"id":"sanguinamento","chance":40},"sub":"la_lama_occulta","subName":"La Lama Occulta"},"Lo spettro di un caduto colpisce chi è maledetto."),
 S("warlock_patrono_celeste_1","warlock","Balsamo di Luce",200,"cura",{pm:4},R("bersaglio",0,4,4),A("singolo"),1,{"sub":"patrono_celeste","subName":"Patrono Celeste"},"Luce dal patrono che rimargina le ferite."),
 S("warlock_patrono_celeste_2","warlock","Anima Radiosa",300,"mag",{pm:6},R("bersaglio",1,4,4),A("cerchio",1),1.3,{"elem":"luce","status":{"id":"cecita","chance":35},"sub":"patrono_celeste","subName":"Patrono Celeste"},"Una vampata radiosa che acceca i nemici."),
 S("warlock_patrono_cosmico_1","warlock","Costellazione Personale",200,"supp",{pm:4},R("bersaglio",0,3,4),A("singolo"),0,{"buff":{"atk":0.2,"rsd":0.2,"dur":3},"sub":"patrono_cosmico","subName":"Patrono Cosmico"},"Una costellazione evocata protegge e potenzia."),
 S("warlock_patrono_cosmico_2","warlock","Vuoto Cosmico",340,"mag",{pm:8},R("bersaglio",1,4,4),A("cerchio",2),1.4,{"elem":"ombra","push":1,"sub":"patrono_cosmico","subName":"Patrono Cosmico"},"Il vuoto tra le stelle spinge via i nemici."),
 S("warlock_patrono_dei_grandi_antichi_1","warlock","Sussurri Risvegliati",200,"mag",{pm:3},R("bersaglio",1,4,4),A("singolo"),0.8,{"elem":"ombra","status":{"id":"paura","chance":45},"sub":"patrono_dei_grandi_antichi","subName":"Patrono dei Grandi Antichi"},"Voci che nessuno dovrebbe capire."),
 S("warlock_patrono_dei_grandi_antichi_2","warlock","Scudo Entropico",320,"mag",{pm:6},R("bersaglio",1,3,4),A("singolo"),1,{"elem":"ombra","hostile":true,"status":{"id":"fragilita","chance":50},"sub":"patrono_dei_grandi_antichi","subName":"Patrono dei Grandi Antichi"},"Il caos spezza le difese del nemico."),
 S("warlock_patrono_fatato_1","warlock","Scivolo Fatato",200,"mag",{pm:3},R("bersaglio",1,4,4),A("singolo"),0.9,{"elem":"luce","teleport":true,"sub":"patrono_fatato","subName":"Patrono Fatato"},"Scivoli nel mondo fatato e ricompari colpendo."),
 S("warlock_patrono_fatato_2","warlock","Presenza Spaventosa",320,"mag",{pm:7},R("bersaglio",1,3,4),A("cerchio",2),0.8,{"elem":"luce","hostile":true,"status":{"id":"paura","chance":55},"sub":"patrono_fatato","subName":"Patrono Fatato"},"Una presenza che incanta e terrorizza."),
 S("warlock_patrono_immondo_1","warlock","Benedizione dell'Oscuro",200,"supp",{pm:3},R("se",0,0,0),A("singolo"),0,{"buff":{"shield":0.3,"def":0.1,"dur":2},"sub":"patrono_immondo","subName":"Patrono immondo"},"L'oscuro ti protegge con una pelle di fuoco."),
 S("warlock_patrono_immondo_2","warlock","Fiamme dell'Abisso",320,"mag",{pm:7},R("bersaglio",1,4,4),A("cerchio",1),1.5,{"elem":"fiamma","status":{"id":"bruciatura","chance":60},"sub":"patrono_immondo","subName":"Patrono immondo"},"Fiamme che bruciano più di quelle normali."),
 S("warlock_patrono_quintessente_1","warlock","Voce del Tuono",200,"mag",{pm:4},R("bersaglio",1,3,4),A("cono",2),1.1,{"elem":"fulmine","push":1,"sub":"patrono_quintessente","subName":"Patrono Quintessente"},"Una voce tonante spinge indietro i nemici."),
 S("warlock_patrono_quintessente_2","warlock","Statura del Gigante",340,"mag",{pm:8},R("bersaglio",1,5,4),A("linea",4),1.5,{"elem":"fulmine","conductive_bonus":0.25,"status":{"id":"paralisi","chance":30},"sub":"patrono_quintessente","subName":"Patrono Quintessente"},"Una saetta lunga come un gigante."),
 S("warlock_patto_del_sole_morente_1","warlock","Ultima Luce",200,"mag",{pm:4},R("bersaglio",1,4,4),A("cerchio",1),1.2,{"elem":"fiamma","status":{"id":"bruciatura","chance":40},"sub":"patto_del_sole_morente","subName":"Patto del Sole Morente"},"Un lampo di sole ormai spento."),
 S("warlock_patto_del_sole_morente_2","warlock","Aura del Crepuscolo",320,"mag",{pm:7},R("bersaglio",1,3,4),A("cerchio",2),1.2,{"elem":"fiamma","hostile":true,"status":{"id":"debolezza","chance":50},"sub":"patto_del_sole_morente","subName":"Patto del Sole Morente"},"Una luce rossa che toglie forza."),
 S("warlock_patto_dell_eterea_1","warlock","Scambio Eterico",200,"mag",{pm:3},R("bersaglio",1,4,4),A("singolo"),0.8,{"elem":"ombra","teleport":true,"sub":"patto_dell_eterea","subName":"Patto dell'Eterea"},"Scambi il posto con la tua ombra eterea."),
 S("warlock_patto_dell_eterea_2","warlock","Passo Fantasma",320,"mag",{pm:7},R("bersaglio",1,3,4),A("singolo"),1.3,{"elem":"ombra","ignoreFacing":true,"noLos":true,"sub":"patto_dell_eterea","subName":"Patto dell'Eterea"},"Passi attraverso gli ostacoli e colpisci."),
 S("warlock_patto_dell_ombra_gelida_1","warlock","Morso del Gelo Ombroso",200,"mag",{pm:4},R("bersaglio",1,4,4),A("singolo"),1.2,{"elem":"gelo","status":{"id":"rallentato","chance":40},"sub":"patto_dell_ombra_gelida","subName":"Patto dell'Ombra Gelida"},"Un dardo di gelo che rallenta."),
 S("warlock_patto_dell_ombra_gelida_2","warlock","Manto d'Ombra",330,"mag",{pm:7},R("bersaglio",1,3,4),A("cerchio",1),1.3,{"elem":"gelo","status":{"id":"congelamento","chance":30},"sub":"patto_dell_ombra_gelida","subName":"Patto dell'Ombra Gelida"},"Un manto di gelo scuro avvolge i nemici."),
 S("warlock_patto_della_nebbia_1","warlock","Voce dalla Nebbia",200,"mag",{pm:3},R("bersaglio",1,4,4),A("cerchio",1),0.9,{"elem":"ombra","status":{"id":"cecita","chance":40},"sub":"patto_della_nebbia","subName":"Patto della Nebbia"},"Una voce nella nebbia che confonde."),
 S("warlock_patto_della_nebbia_2","warlock","Il Velo si Apre",320,"supp",{pm:7},R("bersaglio",1,4,4),A("cerchio",2),1.2,{"elem":"ombra","hostile":true,"status":{"id":"silenzio","chance":45},"sub":"patto_della_nebbia","subName":"Patto della Nebbia"},"Il velo si apre e inghiotte ogni parola.")
);
TAC_PASSIVES.push(
 {"id":"ladro_assassino_p","job":"ladro","name":"Occhio del Boia","ap":220,"gen":true,"desc":"Chi colpisce per primo colpisce meglio: +5% attacco, +10% critico","critAdd":10,"mulAtk":0.05,"sub":"assassino","subName":"Assassino"},
 {"id":"ladro_corsaro_p","job":"ladro","name":"Gambe da Mare","ap":200,"gen":true,"desc":"Equilibrio perfetto anche sul ponte che oscilla: +4% precisione, +6% elusione","eva":6,"hit":4,"sub":"corsaro","subName":"Corsaro"},
 {"id":"ladro_danzatore_d_ombra_p","job":"ladro","name":"Mantello di Penombra","ap":230,"gen":true,"desc":"Le ombre ti coprono quando ti muovi.","eva":8,"sub":"danzatore_d_ombra","subName":"Danzatore d'Ombra"},
 {"id":"ladro_devoto_velato_p","job":"ladro","name":"Fede Segreta","ap":220,"gen":true,"desc":"La fede ti ripara senza che nessuno la veda: +5% resistenza magica, +8% cure","healAdd":0.08,"mulRsd":0.05,"sub":"devoto_velato","subName":"Devoto Velato"},
 {"id":"ladro_esploratore_p","job":"ladro","name":"Passo Silvestre","ap":220,"gen":true,"desc":"Muoversi nel terreno è come respirare: +6% precisione, +4% elusione","hit":6,"eva":4,"sub":"esploratore","subName":"Esploratore"},
 {"id":"ladro_fantasma_p","job":"ladro","name":"Sguardo dei Morti","ap":220,"gen":true,"desc":"Chi ha visto la morte la teme meno: +5% resistenza magica, +8% critico","critAdd":8,"mulRsd":0.05,"sub":"fantasma","subName":"Fantasma"},
 {"id":"ladro_furfante_p","job":"ladro","name":"Piede Leggero","ap":200,"gen":true,"desc":"Agile e difficile da inquadrare: +5% elusione, +6% critico","eva":5,"critAdd":6,"sub":"furfante","subName":"Furfante"},
 {"id":"ladro_gilda_dei_passi_nella_nebbia_p","job":"ladro","name":"Respiro di Nebbia","ap":230,"gen":true,"desc":"La nebbia ti nasconde agli sguardi.","eva":8,"sub":"gilda_dei_passi_nella_nebbia","subName":"Gilda dei Passi nella Nebbia"},
 {"id":"ladro_indagatore_p","job":"ladro","name":"Mente Lucida","ap":220,"gen":true,"desc":"Niente ti sfugge: +8% precisione, +5% critico","hit":8,"critAdd":5,"sub":"indagatore","subName":"Indagatore"},
 {"id":"ladro_lama_spirituale_p","job":"ladro","name":"Scudo della Mente","ap":220,"gen":true,"desc":"Una barriera interiore sempre pronta: +8% resistenza magica, +4% precisione","mulRsd":0.08,"hit":4,"sub":"lama_spirituale","subName":"Lama Spirituale"},
 {"id":"ladro_mistificatore_arcano_p","job":"ladro","name":"Trucco Arcano","ap":220,"gen":true,"desc":"Qualche formula bene a segno: +8% magia, +5% critico","mulMat":0.08,"critAdd":5,"sub":"mistificatore_arcano","subName":"Mistificatore Arcano"},
 {"id":"ladro_pianificatore_p","job":"ladro","name":"Piano di Riserva","ap":220,"gen":true,"desc":"C'è sempre un'alternativa pronta: +6% difesa, +5% precisione","mulDef":0.06,"hit":5,"sub":"pianificatore","subName":"Pianificatore"},
 {"id":"ladro_spadaccino_p","job":"ladro","name":"Gioco di Gambe","ap":220,"gen":true,"desc":"Ti muovi come in una danza: +6% attacco, +5% elusione","mulAtk":0.06,"eva":5,"sub":"spadaccino","subName":"Spadaccino"},
 {"id":"mago_abiuratore_p","job":"mago","name":"Guardia Arcana","ap":230,"gen":true,"desc":"La magia ti protegge dalla magia.","mulRsd":0.1,"sub":"abiuratore","subName":"Abiuratore"},
 {"id":"mago_cantore_della_lama_p","job":"mago","name":"Passo di Danza","ap":220,"gen":true,"desc":"Ogni movimento segue un ritmo: +6% difesa, +5% elusione","mulDef":0.06,"eva":5,"sub":"cantore_della_lama","subName":"Cantore della Lama"},
 {"id":"mago_divinatore_p","job":"mago","name":"Tiro Conservato","ap":220,"gen":true,"desc":"Conservi un tiro buono per il momento giusto: +8% precisione, +6% critico","hit":8,"critAdd":6,"sub":"divinatore","subName":"Divinatore"},
 {"id":"mago_illusionista_p","job":"mago","name":"Doppio Fantasma","ap":230,"gen":true,"desc":"Un'immagine di te stesso confonde i nemici.","eva":8,"sub":"illusionista","subName":"Illusionista"},
 {"id":"mago_invocatore_p","job":"mago","name":"Sapere dell'Invocatore","ap":230,"gen":true,"desc":"Più potenza in ogni formula.","mulMat":0.1,"sub":"invocatore","subName":"Invocatore"},
 {"id":"mago_magia_della_guerra_p","job":"mago","name":"Ingegno Tattico","ap":220,"gen":true,"desc":"Il campo di battaglia è la tua pagina: +6% resistenza magica, +5% magia","mulRsd":0.06,"mulMat":0.05,"sub":"magia_della_guerra","subName":"Magia della Guerra"},
 {"id":"mago_ordine_degli_scribi_p","job":"mago","name":"Penna Veloce","ap":220,"gen":true,"desc":"Scrivi la formula prima degli altri: +6% magia, +5% precisione","mulMat":0.06,"hit":5,"sub":"ordine_degli_scribi","subName":"Ordine degli Scribi"},
 {"id":"mago_scuola_dell_ammaliamento_p","job":"mago","name":"Voce Suadente","ap":220,"gen":true,"desc":"Le parole giuste al momento giusto: +5% resistenza magica, +5% precisione","hit":5,"mulRsd":0.05,"sub":"scuola_dell_ammaliamento","subName":"Scuola dell'Ammaliamento"},
 {"id":"mago_scuola_dell_evocazione_p","job":"mago","name":"Concentrazione","ap":220,"gen":true,"desc":"Nulla ti distrae dal rito: +7% magia, +3% elusione","mulMat":0.07,"eva":3,"sub":"scuola_dell_evocazione","subName":"Scuola dell'Evocazione"},
 {"id":"mago_scuola_della_necromanzia_p","job":"mago","name":"Corpo Impervio","ap":230,"gen":true,"desc":"La morte ti ha già dato un'occhiata e se ne è andata: +5% resistenza magica, +6% cure","mulRsd":0.05,"healAdd":0.06,"sub":"scuola_della_necromanzia","subName":"Scuola della Necromanzia"},
 {"id":"mago_scuola_della_trasmutazione_p","job":"mago","name":"Corpo Mutevole","ap":230,"gen":true,"desc":"Il corpo si adatta alla minaccia: +5% attacco, +6% difesa","mulDef":0.06,"mulAtk":0.05,"sub":"scuola_della_trasmutazione","subName":"Scuola della Trasmutazione"},
 {"id":"mago_tradizione_della_conoscenza__p","job":"mago","name":"Occhio Oltre il Velo","ap":230,"gen":true,"desc":"Vedi ciò che altri ignorano: +5% magia, +8% critico","critAdd":8,"mulMat":0.05,"sub":"tradizione_della_conoscenza_","subName":"Tradizione della Conoscenza Proibita"},
 {"id":"warlock_il_genio_p","job":"warlock","name":"Dono Elementale","ap":220,"gen":true,"desc":"Il genio ti passa una piccola difesa: +6% resistenza magica, +5% magia","mulRsd":0.06,"mulMat":0.05,"sub":"il_genio","subName":"Il Genio"},
 {"id":"warlock_l_insondabile_p","job":"warlock","name":"Anima Oceanica","ap":230,"gen":true,"desc":"Hai la calma e la pressione del mare.","mulRsd":0.08,"sub":"l_insondabile","subName":"L'Insondabile"},
 {"id":"warlock_la_lama_occulta_p","job":"warlock","name":"Armatura dei Sortilegi","ap":230,"gen":true,"desc":"Il sortilegio ti rende più pericoloso: +6% attacco, +6% critico","mulAtk":0.06,"critAdd":6,"sub":"la_lama_occulta","subName":"La Lama Occulta"},
 {"id":"warlock_patrono_celeste_p","job":"warlock","name":"Resilienza Celeste","ap":220,"gen":true,"desc":"La luce ti ripara: +4% resistenza magica, +8% cure","healAdd":0.08,"mulRsd":0.04,"sub":"patrono_celeste","subName":"Patrono Celeste"},
 {"id":"warlock_patrono_cosmico_p","job":"warlock","name":"Luce delle Stelle","ap":230,"gen":true,"desc":"Una luce lontana ti guida: +5% resistenza magica, +6% magia","mulMat":0.06,"mulRsd":0.05,"sub":"patrono_cosmico","subName":"Patrono Cosmico"},
 {"id":"warlock_patrono_dei_grandi_antichi_p","job":"warlock","name":"Mente Alveare","ap":230,"gen":true,"desc":"Una mente più grande protegge la tua: +8% resistenza magica, +3% elusione","mulRsd":0.08,"eva":3,"sub":"patrono_dei_grandi_antichi","subName":"Patrono dei Grandi Antichi"},
 {"id":"warlock_patrono_fatato_p","job":"warlock","name":"Difese Fatate","ap":220,"gen":true,"desc":"Il piccolo popolo ti guida via dai colpi.","eva":7,"sub":"patrono_fatato","subName":"Patrono Fatato"},
 {"id":"warlock_patrono_immondo_p","job":"warlock","name":"Resilienza Immonda","ap":230,"gen":true,"desc":"Il patto ti ripara a ogni caduta: +5% attacco, +6% cure","healAdd":0.06,"mulAtk":0.05,"sub":"patrono_immondo","subName":"Patrono immondo"},
 {"id":"warlock_patrono_quintessente_p","job":"warlock","name":"Forza della Tempesta","ap":230,"gen":true,"desc":"Dentro di te c'è un temporale: +6% attacco, +5% difesa","mulAtk":0.06,"mulDef":0.05,"sub":"patrono_quintessente","subName":"Patrono Quintessente"},
 {"id":"warlock_patto_del_sole_morente_p","job":"warlock","name":"Calore del Sole","ap":230,"gen":true,"desc":"L'ultimo calore di un sole ti scalda: +8% magia, +4% cure","mulMat":0.08,"healAdd":0.04,"sub":"patto_del_sole_morente","subName":"Patto del Sole Morente"},
 {"id":"warlock_patto_dell_eterea_p","job":"warlock","name":"Presenza Eterea","ap":230,"gen":true,"desc":"Sei a metà tra due piani: +3% precisione, +8% elusione","eva":8,"hit":3,"sub":"patto_dell_eterea","subName":"Patto dell'Eterea"},
 {"id":"warlock_patto_dell_ombra_gelida_p","job":"warlock","name":"Gelo e Oscurità","ap":230,"gen":true,"desc":"Il freddo ti rende più duro: +5% difesa, +6% resistenza magica","mulRsd":0.06,"mulDef":0.05,"sub":"patto_dell_ombra_gelida","subName":"Patto dell'Ombra Gelida"},
 {"id":"warlock_patto_della_nebbia_p","job":"warlock","name":"Passo Sfuggente","ap":230,"gen":true,"desc":"Sfuggi come nebbia tra le dita: +4% resistenza magica, +6% elusione","eva":6,"mulRsd":0.04,"sub":"patto_della_nebbia","subName":"Patto della Nebbia"}
);

// Specializzazioni sottoclassi bardo e druido (originali Mythrender)
TAC_SKILLS.push(
 S("bardo_collegio_dei_cantori_1","bardo","Coro a Più Voci",200,"supp",{pm:3},R("bersaglio",0,4,4),A("cerchio",2),0,{"buff":{"atk":0.15,"def":0.15,"dur":2},"sub":"collegio_dei_cantori","subName":"Collegio dei Cantori"},"Un canto corale rafforza attacco e difesa degli alleati."),
 S("bardo_collegio_dei_cantori_2","bardo","Requiem dei Caduti",300,"mag",{pm:7},R("bersaglio",1,4,4),A("cerchio",2),1.3,{"elem":"ombra","status":{"id":"paura","chance":35},"sub":"collegio_dei_cantori","subName":"Collegio dei Cantori"},"Un canto funebre che spaventa i nemici vicini."),
 S("bardo_collegio_dei_racconti_proibi_1","bardo","Capitolo Rimosso",200,"mag",{pm:4},R("bersaglio",1,4,4),A("singolo"),1.3,{"elem":"ombra","status":{"id":"silenzio","chance":40},"sub":"collegio_dei_racconti_proibi","subName":"Collegio dei Racconti Proibiti"},"Una storia che zittisce chi la ascolta."),
 S("bardo_collegio_dei_racconti_proibi_2","bardo","L'Ultima Pagina",320,"mag",{pm:8},R("bersaglio",1,4,4),A("cerchio",1),1.3,{"elem":"ombra","status":{"id":"paura","chance":45},"mark":{"dmgTaken":0.15,"dur":2},"sub":"collegio_dei_racconti_proibi","subName":"Collegio dei Racconti Proibiti"},"Il finale proibito terrorizza e segna i nemici."),
 S("bardo_collegio_dei_sussurri_1","bardo","Lama di Sussurri",200,"mag",{pm:3},R("bersaglio",1,4,4),A("singolo"),1.3,{"elem":"ombra","never_miss":true,"status":{"id":"cecita","chance":25},"sub":"collegio_dei_sussurri","subName":"Collegio dei Sussurri"},"Un sussurro che ferisce la mente senza fallire."),
 S("bardo_collegio_dei_sussurri_2","bardo","Ombra Rubata",300,"mag",{pm:7},R("bersaglio",1,3,3),A("cerchio",1),1.2,{"elem":"ombra","status":{"id":"debolezza","chance":50},"noLos":true,"sub":"collegio_dei_sussurri","subName":"Collegio dei Sussurri"},"Un'ombra strappata ai nemici li indebolisce."),
 S("bardo_collegio_del_fascino_1","bardo","Presenza Incantevole",220,"supp",{pm:4},R("bersaglio",1,4,4),A("singolo"),0,{"hostile":true,"taunt":2,"status":{"id":"marchio","chance":80},"sub":"collegio_del_fascino","subName":"Collegio del Fascino"},"Il bersaglio non ti stacca gli occhi di dosso."),
 S("bardo_collegio_del_fascino_2","bardo","Splendore Glorioso",320,"supp",{pm:7},R("bersaglio",1,3,3),A("cerchio",2),0,{"hostile":true,"status":{"id":"rallentato","chance":70},"push":1,"sub":"collegio_del_fascino","subName":"Collegio del Fascino"},"Uno splendore che frena e respinge i nemici."),
 S("bardo_collegio_del_valore_1","bardo","Marcia di Battaglia",200,"supp",{pm:3},R("bersaglio",0,3,3),A("cerchio",1),0,{"buff":{"atk":0.25,"shield":0.1,"dur":2},"sub":"collegio_del_valore","subName":"Collegio del Valore"},"Un ritmo di guerra: più forza e una guardia in più."),
 S("bardo_collegio_del_valore_2","bardo","Ritornello del Prode",300,"fis",{pt:5},R("mischia",1,1,2),A("singolo"),0.85,{"hits":2,"buff":{"atk":0.1,"dur":2},"sub":"collegio_del_valore","subName":"Collegio del Valore"},"Due fendenti a tempo di musica."),
 S("bardo_collegio_dell_eloquenza_1","bardo","Parola Tagliente",200,"mag",{pm:3},R("bersaglio",1,4,4),A("singolo"),1.1,{"elem":"luce","status":{"id":"debolezza","chance":55},"sub":"collegio_dell_eloquenza","subName":"Collegio dell'Eloquenza"},"Una frase che toglie forza al bersaglio."),
 S("bardo_collegio_dell_eloquenza_2","bardo","Discorso Inarrestabile",300,"supp",{pm:6},R("bersaglio",0,4,4),A("cerchio",2),0,{"buff":{"atk":0.2,"rsd":0.2,"dur":2},"cleanse":true,"sub":"collegio_dell_eloquenza","subName":"Collegio dell'Eloquenza"},"Un discorso che libera e galvanizza gli alleati."),
 S("bardo_collegio_della_creazione_1","bardo","Scintilla Creatrice",200,"supp",{pm:3},R("bersaglio",0,4,4),A("singolo"),0,{"buff":{"def":0.2,"shield":0.15,"dur":3},"sub":"collegio_della_creazione","subName":"Collegio della Creazione"},"Un oggetto fatto di nota protegge un alleato."),
 S("bardo_collegio_della_creazione_2","bardo","Opera Danzante",320,"mag",{pm:6},R("bersaglio",1,4,4),A("cerchio",1),1.2,{"elem":"luce","status":{"id":"immobile","chance":35},"sub":"collegio_della_creazione","subName":"Collegio della Creazione"},"Costrutti danzanti intralciano i nemici."),
 S("bardo_collegio_della_danza_1","bardo","Giro di Brezza",200,"supp",{pm:3},R("se",0,0,0),A("singolo"),0,{"buff":{"def":0.15,"dur":2},"status":{"id":"accelerato","chance":100},"retreat":2,"sub":"collegio_della_danza","subName":"Collegio della Danza"},"Un passo di danza: sposta indietro e accelera."),
 S("bardo_collegio_della_danza_2","bardo","Coreografia Tagliente",300,"fis",{pt:5},R("mischia",1,1,2),A("cerchio",1),1.1,{"ignoreFacing":true,"leapTo":true,"sub":"collegio_della_danza","subName":"Collegio della Danza"},"Una piroetta che colpisce tutti gli avversari vicini."),
 S("bardo_collegio_della_follia_1","bardo","Sinfonia Frammentata",220,"mag",{pm:4},R("bersaglio",1,4,4),A("cerchio",1),1.1,{"elem":"ombra","status":{"id":"paura","chance":40},"sub":"collegio_della_follia","subName":"Collegio della Follia"},"Note stridenti che gettano i nemici nel panico."),
 S("bardo_collegio_della_follia_2","bardo","Voce della Discordia",320,"supp",{pm:7},R("bersaglio",1,4,4),A("cerchio",2),0,{"hostile":true,"status":{"id":"cecita","chance":55},"mark":{"dmgTaken":0.2,"dur":2},"sub":"collegio_della_follia","subName":"Collegio della Follia"},"Una discordia che acceca e segna chi la sente."),
 S("bardo_collegio_della_lama_incantat_1","bardo","Trama nell'Acciaio",200,"fis",{pm:3},R("mischia",1,1,2),A("singolo"),1.3,{"elem":"fulmine","conductive_bonus":0.25,"sub":"collegio_della_lama_incantat","subName":"Collegio della Lama Incantata"},"Un fendente intessuto di magia elettrica."),
 S("bardo_collegio_della_lama_incantat_2","bardo","Sinfonia d'Acciaio",320,"fis",{pm:6},R("mischia",1,1,2),A("singolo"),0.8,{"hits":3,"elem":"fulmine","sub":"collegio_della_lama_incantat","subName":"Collegio della Lama Incantata"},"Tre colpi di lama in rapida cadenza."),
 S("bardo_collegio_della_sapienza_1","bardo","Commento Acuto",200,"mag",{pm:3},R("bersaglio",1,4,4),A("singolo"),1.2,{"elem":"luce","status":{"id":"fragilita","chance":50},"sub":"collegio_della_sapienza","subName":"Collegio della Sapienza"},"Un commento acuto: il bersaglio diventa fragile."),
 S("bardo_collegio_della_sapienza_2","bardo","Abilità Impareggiabile",300,"supp",{pm:5},R("bersaglio",0,4,4),A("cerchio",1),0,{"buff":{"atk":0.2,"def":0.2,"dur":2},"status":{"id":"benedizione","chance":80},"sub":"collegio_della_sapienza","subName":"Collegio della Sapienza"},"La saggezza di mille storie guida gli alleati."),
 S("bardo_collegio_delle_carte_1","bardo","Lancio di Carte",200,"dist",{pm:3},R("bersaglio",1,4,4),A("linea",3),1.2,{"elem":"luce","critAdd":20,"sub":"collegio_delle_carte","subName":"Collegio delle Carte"},"Carte arcane affilate in linea retta."),
 S("bardo_collegio_delle_carte_2","bardo","Mano Vincente",330,"mag",{pm:7},R("bersaglio",1,4,4),A("cerchio",1),1.4,{"elem":"fiamma","status":{"id":"marchio","chance":60},"critAdd":25,"sub":"collegio_delle_carte","subName":"Collegio delle Carte"},"La carta giusta: danno alto e bersaglio segnato."),
 S("bardo_collegio_delle_marionette_1","bardo","Fili Vendicativi",200,"mag",{pm:4},R("bersaglio",1,4,4),A("singolo"),1.1,{"elem":"ombra","status":{"id":"immobile","chance":45},"sub":"collegio_delle_marionette","subName":"Collegio delle Marionette"},"Fili invisibili che bloccano il bersaglio."),
 S("bardo_collegio_delle_marionette_2","bardo","Balzo Teleguidato",300,"supp",{pm:5},R("bersaglio",1,5,5),A("singolo"),0.8,{"teleport":true,"status":{"id":"rallentato","chance":50},"hostile":true,"sub":"collegio_delle_marionette","subName":"Collegio delle Marionette"},"Ti teletrasporti sul bersaglio e lo rallenti."),
 S("bardo_collegio_delle_spade_1","bardo","Virtuosismo della Lama",200,"fis",{pt:3},R("mischia",1,1,2),A("singolo"),0.85,{"hits":2,"sub":"collegio_delle_spade","subName":"Collegio delle Spade"},"Due fendenti in rapida successione."),
 S("bardo_collegio_delle_spade_2","bardo","Ballo di Spade",330,"fis",{pt:6},R("mischia",1,1,2),A("cerchio",1),1.3,{"status":{"id":"sanguinamento","chance":50},"sub":"collegio_delle_spade","subName":"Collegio delle Spade"},"Un ballo di lame: ferite sanguinanti a tutti attorno."),
 S("druido_circolo_dei_sogni_1","druido","Balsamo dell'Estate",200,"cura",{pm:4},R("bersaglio",0,4,4),A("singolo"),1.2,{"status":{"id":"rigenerazione","chance":100},"sub":"circolo_dei_sogni","subName":"Circolo dei Sogni"},"Un balsamo onirico che cura e rigenera."),
 S("druido_circolo_dei_sogni_2","druido","Sentiero Nascosto",300,"supp",{pm:5},R("se",0,0,0),A("cerchio",2),0,{"teleport":true,"buff":{"def":0.15,"dur":2},"cleanse":true,"sub":"circolo_dei_sogni","subName":"Circolo dei Sogni"},"Un passo tra i sogni: scatta, libera e protegge."),
 S("druido_circolo_del_fuoco_selvaggio_1","druido","Brace Viva",200,"mag",{pm:4},R("bersaglio",1,4,4),A("cerchio",1),1.3,{"elem":"fiamma","status":{"id":"bruciatura","chance":55},"sub":"circolo_del_fuoco_selvaggio","subName":"Circolo del Fuoco Selvaggio"},"Brace che divora i nemici vicini."),
 S("druido_circolo_del_fuoco_selvaggio_2","druido","Rinascita Ardente",330,"mag",{pm:7},R("bersaglio",1,4,4),A("cerchio",2),1.4,{"elem":"fiamma","status":{"id":"bruciatura","chance":60},"push":1,"sub":"circolo_del_fuoco_selvaggio","subName":"Circolo del Fuoco Selvaggio"},"Un'ondata di fuoco che spinge i nemici indietro."),
 S("druido_circolo_del_mare_1","druido","Onda Montante",200,"mag",{pm:4},R("bersaglio",1,4,4),A("cono",2),1.2,{"elem":"gelo","push":1,"sub":"circolo_del_mare","subName":"Circolo del Mare"},"Un'onda che travolge e spinge i nemici."),
 S("druido_circolo_del_mare_2","druido","Maroso Folgorante",320,"mag",{pm:7},R("bersaglio",1,4,4),A("cerchio",2),1.3,{"elem":"fulmine","status":{"id":"paralisi","chance":30},"conductive_bonus":0.25,"sub":"circolo_del_mare","subName":"Circolo del Mare"},"Tempesta marina: fulmini sui nemici bagnati."),
 S("druido_circolo_del_pastore_1","druido","Richiamo del Branco",200,"supp",{pm:3},R("bersaglio",0,3,3),A("cerchio",1),0,{"buff":{"def":0.2,"shield":0.1,"dur":2},"sub":"circolo_del_pastore","subName":"Circolo del Pastore"},"Il richiamo dei boschi protegge gli alleati vicini."),
 S("druido_circolo_del_pastore_2","druido","Spirito Guardiano",300,"cura",{pm:6},R("bersaglio",0,4,4),A("cerchio",2),1,{"buff":{"rsd":0.15,"dur":2},"sub":"circolo_del_pastore","subName":"Circolo del Pastore"},"Spiriti custodi curano e proteggono il gruppo."),
 S("druido_circolo_del_raccolto_amaro_1","druido","Mietitura Spettrale",200,"fis",{pm:4},R("mischia",1,1,2),A("cono",1),1.3,{"elem":"ombra","status":{"id":"sanguinamento","chance":45},"sub":"circolo_del_raccolto_amaro","subName":"Circolo del Raccolto Amaro"},"Un fendente di falce che apre ferite."),
 S("druido_circolo_del_raccolto_amaro_2","druido","Il Prezzo del Raccolto",330,"mag",{pm:7},R("bersaglio",1,4,4),A("cerchio",1),1.2,{"elem":"ombra","mark":{"dmgTaken":0.2,"dur":2},"status":{"id":"debolezza","chance":50},"sub":"circolo_del_raccolto_amaro","subName":"Circolo del Raccolto Amaro"},"Il campo chiede il suo prezzo: nemici segnati e deboli."),
 S("druido_circolo_del_sole_1","druido","Raggio di Mezzogiorno",200,"mag",{pm:5},R("bersaglio",1,5,5),A("linea",4),1.1,{"elem":"luce","status":{"id":"cecita","chance":35},"sub":"circolo_del_sole","subName":"Circolo del Sole"},"Un raggio abbagliante in linea retta."),
 S("druido_circolo_del_sole_2","druido","Corona Solare",320,"supp",{pm:6},R("bersaglio",0,3,3),A("cerchio",2),0,{"buff":{"atk":0.2,"shield":0.15,"dur":2},"status":{"id":"benedizione","chance":70},"sub":"circolo_del_sole","subName":"Circolo del Sole"},"Una corona di luce potenzia e protegge gli alleati."),
 S("druido_circolo_dell_artiglio_1","druido","Zanne e Artigli",200,"fis",{pt:3},R("mischia",1,1,2),A("singolo"),0.85,{"hits":2,"status":{"id":"sanguinamento","chance":35},"sub":"circolo_dell_artiglio","subName":"Circolo dell'Artiglio"},"Due fendenti selvaggi che lacerano."),
 S("druido_circolo_dell_artiglio_2","druido","Balzo Ferino",320,"fis",{pt:5},R("bersaglio",2,4,4),A("singolo"),1.5,{"leapTo":true,"backBonus":0.3,"sub":"circolo_dell_artiglio","subName":"Circolo dell'Artiglio"},"Un balzo sul bersaglio: più forte se alle spalle."),
 S("druido_circolo_della_luna_1","druido","Morso Lunare",200,"fis",{pt:4},R("mischia",1,1,2),A("singolo"),1.4,{"elem":"luce","critAdd":15,"sub":"circolo_della_luna","subName":"Circolo della Luna"},"Un morso di luce lunare che sfonda la guardia."),
 S("druido_circolo_della_luna_2","druido","Ruggito dell'Eclissi",330,"supp",{pm:6},R("bersaglio",0,2,2),A("cerchio",2),0,{"hostile":true,"taunt":2,"status":{"id":"paura","chance":45},"buff":{"def":0.15,"dur":2},"sub":"circolo_della_luna","subName":"Circolo della Luna"},"Un ruggito che attira e terrorizza i nemici."),
 S("druido_circolo_della_terra_1","druido","Ausilio dalla Terra",200,"cura",{pm:4},R("bersaglio",0,4,4),A("cerchio",1),1.1,{"sub":"circolo_della_terra","subName":"Circolo della Terra"},"La terra ridona forza agli alleati vicini."),
 S("druido_circolo_della_terra_2","druido","Interdizione della Natura",300,"supp",{pm:5},R("bersaglio",0,4,4),A("cerchio",2),0,{"cleanse":true,"buff":{"rsd":0.25,"dur":3},"sub":"circolo_della_terra","subName":"Circolo della Terra"},"Libera dai malanni e rende resistenti alla magia."),
 S("druido_circolo_delle_spine_1","druido","Rovi Vincolanti",200,"mag",{pm:4},R("bersaglio",1,4,4),A("cerchio",1),1.1,{"status":{"id":"immobile","chance":50},"hostile":true,"sub":"circolo_delle_spine","subName":"Circolo delle Spine"},"Rovi che avvolgono e bloccano i nemici."),
 S("druido_circolo_delle_spine_2","druido","Manto di Spine",320,"supp",{pm:5},R("se",0,0,0),A("cerchio",1),0,{"buff":{"def":0.25,"shield":0.2,"dur":3},"taunt":1,"sub":"circolo_delle_spine","subName":"Circolo delle Spine"},"Una veste spinosa: chi ti colpisce si ferisce."),
 S("druido_circolo_delle_spore_1","druido","Alone di Spore",200,"mag",{pm:4},R("bersaglio",1,4,4),A("cerchio",1),1.1,{"status":{"id":"veleno","chance":60},"sub":"circolo_delle_spore","subName":"Circolo delle Spore"},"Una nube di spore che avvelena."),
 S("druido_circolo_delle_spore_2","druido","Diffusione di Spore",320,"mag",{pm:7},R("bersaglio",1,4,4),A("cerchio",2),1.2,{"status":{"id":"debolezza","chance":55},"elem":"ombra","sub":"circolo_delle_spore","subName":"Circolo delle Spore"},"Spore che indeboliscono ogni nemico nell'area."),
 S("druido_circolo_delle_spore_rielabor_1","druido","Entità Simbiotica",200,"supp",{pm:3},R("se",0,0,0),A("cerchio",1),0,{"buff":{"atk":0.2,"shield":0.1,"dur":2},"sub":"circolo_delle_spore_rielabor","subName":"Circolo delle Spore (rielaborato)"},"Un fungo simbiotico dà forza e una guardia in più."),
 S("druido_circolo_delle_spore_rielabor_2","druido","Infestazione Fungina",330,"mag",{pm:6},R("bersaglio",1,4,4),A("singolo"),1.3,{"status":{"id":"veleno","chance":70},"mark":{"dmgTaken":0.15,"dur":2},"sub":"circolo_delle_spore_rielabor","subName":"Circolo delle Spore (rielaborato)"},"Spore che infestano e segnano il bersaglio."),
 S("druido_circolo_delle_stelle_1","druido","Carta delle Stelle",200,"mag",{pm:3},R("bersaglio",1,5,5),A("singolo"),1.2,{"elem":"luce","never_miss":true,"status":{"id":"marchio","chance":50},"sub":"circolo_delle_stelle","subName":"Circolo delle Stelle"},"Un dardo di luce stellare che non manca mai."),
 S("druido_circolo_delle_stelle_2","druido","Auspicio delle Stelle",320,"supp",{pm:6},R("bersaglio",0,4,4),A("cerchio",2),0,{"buff":{"atk":0.2,"def":0.2,"dur":2},"status":{"id":"accelerato","chance":60},"sub":"circolo_delle_stelle","subName":"Circolo delle Stelle"},"Le stelle sorridono: alleati più forti e veloci.")
);
TAC_PASSIVES.push(
 {"id":"bardo_collegio_dei_cantori_p","job":"bardo","name":"Voce Portante","ap":200,"gen":true,"desc":"La voce arriva lontano: più precisione e magia.","hit":6,"mulMat":0.06,"sub":"collegio_dei_cantori","subName":"Collegio dei Cantori"},
 {"id":"bardo_collegio_dei_racconti_proibi_p","job":"bardo","name":"Voce dei Racconti Oscuri","ap":220,"gen":true,"desc":"Le storie proibite temprano la mente: +8% resistenza magica, +6% critico","mulRsd":0.08,"critAdd":6,"sub":"collegio_dei_racconti_proibi","subName":"Collegio dei Racconti Proibiti"},
 {"id":"bardo_collegio_dei_sussurri_p","job":"bardo","name":"Orecchio nell'Ombra","ap":200,"gen":true,"desc":"Cogli i punti deboli e sfuggi ai colpi: +4% elusione, +8% critico","critAdd":8,"eva":4,"sub":"collegio_dei_sussurri","subName":"Collegio dei Sussurri"},
 {"id":"bardo_collegio_del_fascino_p","job":"bardo","name":"Magnetismo","ap":210,"gen":true,"desc":"Chi ti attacca perde slancio: +5% difesa, +6% elusione","eva":6,"mulDef":0.05,"sub":"collegio_del_fascino","subName":"Collegio del Fascino"},
 {"id":"bardo_collegio_del_valore_p","job":"bardo","name":"Cuore da Soldato","ap":220,"gen":true,"desc":"Addestrato in armi e scudi: +6% attacco, +8% difesa","mulDef":0.08,"mulAtk":0.06,"sub":"collegio_del_valore","subName":"Collegio del Valore"},
 {"id":"bardo_collegio_dell_eloquenza_p","job":"bardo","name":"Arte Oratoria","ap":200,"gen":true,"desc":"Parole misurate, colpi mirati: +7% resistenza magica, +5% precisione","hit":5,"mulRsd":0.07,"sub":"collegio_dell_eloquenza","subName":"Collegio dell'Eloquenza"},
 {"id":"bardo_collegio_della_creazione_p","job":"bardo","name":"Granello di Potenziale","ap":210,"gen":true,"desc":"Ogni nota lascia un po' di forza: +5% magia, +8% cure","healAdd":0.08,"mulMat":0.05,"sub":"collegio_della_creazione","subName":"Collegio della Creazione"},
 {"id":"bardo_collegio_della_danza_p","job":"bardo","name":"Difesa da Danzatore","ap":210,"gen":true,"desc":"Il corpo in movimento è difficile da colpire.","eva":8,"sub":"collegio_della_danza","subName":"Collegio della Danza"},
 {"id":"bardo_collegio_della_follia_p","job":"bardo","name":"Eco della Pazzia","ap":210,"gen":true,"desc":"Il caos nella voce rende i colpi imprevedibili: +5% magia, +10% critico","critAdd":10,"mulMat":0.05,"sub":"collegio_della_follia","subName":"Collegio della Follia"},
 {"id":"bardo_collegio_della_lama_incantat_p","job":"bardo","name":"Danza della Lama Incantata","ap":220,"gen":true,"desc":"Lama e magia suonano all'unisono: +7% attacco, +5% magia","mulAtk":0.07,"mulMat":0.05,"sub":"collegio_della_lama_incantat","subName":"Collegio della Lama Incantata"},
 {"id":"bardo_collegio_della_sapienza_p","job":"bardo","name":"Scoperte Magiche","ap":210,"gen":true,"desc":"Hai sempre un trucco in più: +8% magia, +4% precisione","mulMat":0.08,"hit":4,"sub":"collegio_della_sapienza","subName":"Collegio della Sapienza"},
 {"id":"bardo_collegio_delle_carte_p","job":"bardo","name":"Carte Fortunate","ap":220,"gen":true,"desc":"La fortuna gira a tuo favore: +4% precisione, +12% critico","critAdd":12,"hit":4,"sub":"collegio_delle_carte","subName":"Collegio delle Carte"},
 {"id":"bardo_collegio_delle_marionette_p","job":"bardo","name":"Esibizione Protettiva","ap":210,"gen":true,"desc":"I fili ti sorreggono nei momenti duri: +7% difesa, +6% cure","mulDef":0.07,"healAdd":0.06,"sub":"collegio_delle_marionette","subName":"Collegio delle Marionette"},
 {"id":"bardo_collegio_delle_spade_p","job":"bardo","name":"Stile di Combattimento","ap":220,"gen":true,"desc":"Ogni lama è un'altra nota: +8% attacco, +5% precisione","mulAtk":0.08,"hit":5,"sub":"collegio_delle_spade","subName":"Collegio delle Spade"},
 {"id":"druido_circolo_dei_sogni_p","job":"druido","name":"Corte dell'Estate","ap":210,"gen":true,"desc":"Le cure ricevute e date crescono.","healAdd":0.1,"sub":"circolo_dei_sogni","subName":"Circolo dei Sogni"},
 {"id":"druido_circolo_del_fuoco_selvaggio_p","job":"druido","name":"Fuoco che Risana","ap":220,"gen":true,"desc":"Il fuoco cura chi lo comanda: +8% magia, +5% cure","mulMat":0.08,"healAdd":0.05,"sub":"circolo_del_fuoco_selvaggio","subName":"Circolo del Fuoco Selvaggio"},
 {"id":"druido_circolo_del_mare_p","job":"druido","name":"Rifugio dell'Abisso","ap":210,"gen":true,"desc":"Le acque ti riparano da colpi e magie: +5% difesa, +8% resistenza magica","mulRsd":0.08,"mulDef":0.05,"sub":"circolo_del_mare","subName":"Circolo del Mare"},
 {"id":"druido_circolo_del_pastore_p","job":"druido","name":"Lingua dei Boschi","ap":200,"gen":true,"desc":"Capisci i boschi e loro capiscono te: +6% resistenza magica, +7% cure","healAdd":0.07,"mulRsd":0.06,"sub":"circolo_del_pastore","subName":"Circolo del Pastore"},
 {"id":"druido_circolo_del_raccolto_amaro_p","job":"druido","name":"Patto della Terra Coltivata","ap":220,"gen":true,"desc":"Il patto con la terra indurisce corpo e braccio: +5% attacco, +7% difesa","mulDef":0.07,"mulAtk":0.05,"sub":"circolo_del_raccolto_amaro","subName":"Circolo del Raccolto Amaro"},
 {"id":"druido_circolo_del_sole_p","job":"druido","name":"Fiamma Vitale","ap":210,"gen":true,"desc":"La luce del sole nutre incantesimi e cure.","mulMat":0.07,"healAdd":0.06,"sub":"circolo_del_sole","subName":"Circolo del Sole"},
 {"id":"druido_circolo_dell_artiglio_p","job":"druido","name":"Ferocia Selvaggia","ap":220,"gen":true,"desc":"Un druido da mischia: +9% attacco, +4% precisione","mulAtk":0.09,"hit":4,"sub":"circolo_dell_artiglio","subName":"Circolo dell'Artiglio"},
 {"id":"druido_circolo_della_luna_p","job":"druido","name":"Colpi Primordiali","ap":220,"gen":true,"desc":"Forza e pelle di bestia lunare: +6% attacco, +6% difesa","mulAtk":0.06,"mulDef":0.06,"sub":"circolo_della_luna","subName":"Circolo della Luna"},
 {"id":"druido_circolo_della_terra_p","job":"druido","name":"Recupero Naturale","ap":210,"gen":true,"desc":"La natura guarisce chi la rispetta: +5% resistenza magica, +10% cure","healAdd":0.1,"mulRsd":0.05,"sub":"circolo_della_terra","subName":"Circolo della Terra"},
 {"id":"druido_circolo_delle_spine_p","job":"druido","name":"Pelle Corazzata","ap":220,"gen":true,"desc":"Corteccia e spine proteggono il corpo: +10% difesa, +3% elusione","mulDef":0.1,"eva":3,"sub":"circolo_delle_spine","subName":"Circolo delle Spine"},
 {"id":"druido_circolo_delle_spore_p","job":"druido","name":"Corpo Fungino","ap":210,"gen":true,"desc":"Il fungo che ti abita resiste ai malanni: +8% resistenza magica, +6% cure","mulRsd":0.08,"healAdd":0.06,"sub":"circolo_delle_spore","subName":"Circolo delle Spore"},
 {"id":"druido_circolo_delle_spore_rielabor_p","job":"druido","name":"Aura Simbiotica","ap":220,"gen":true,"desc":"Un'aura di spore avvolge e rinforza: +6% resistenza magica, +6% magia","mulMat":0.06,"mulRsd":0.06,"sub":"circolo_delle_spore_rielabor","subName":"Circolo delle Spore (rielaborato)"},
 {"id":"druido_circolo_delle_stelle_p","job":"druido","name":"Figura Stellare","ap":220,"gen":true,"desc":"La luce delle stelle guida ogni gesto: +7% magia, +5% precisione, +6% critico","mulMat":0.07,"hit":5,"critAdd":6,"sub":"circolo_delle_stelle","subName":"Circolo delle Stelle"}
);

// Specializzazioni sottoclassi: monaco e stregone (originali Mythrender)
TAC_SKILLS.push(
 S("monaco_guerriero_d_ombra_1","monaco","Passo nel Buio",210,"fis",{pt:3},R("bersaglio",2,4,3),A("singolo"),0.9,{sub:"guerriero_d_ombra",subName:"Guerriero d'Ombra",teleport:true,backBonus:0.4,elem:"ombra"},"Svanisci e riappari alle spalle del nemico."),
 S("monaco_guerriero_d_ombra_2","monaco","Velo del Silenzio",290,"fis",{pt:6},R("mischia",1,1,2),A("singolo"),1,{sub:"guerriero_d_ombra",subName:"Guerriero d'Ombra",elem:"ombra",status:{id:"cecita",chance:45},critAdd:20,hostile:true},"Un colpo nell'ombra che acceca e punta al punto debole."),
 S("monaco_guerriero_degli_elementi_1","monaco","Onda Ardente",220,"fis",{pt:4},R("mischia",1,2,2),A("cono",2),0.8,{sub:"guerriero_degli_elementi",subName:"Guerriero degli Elementi",elem:"fiamma",status:{id:"bruciatura",chance:35}},"Un fendente di calore che investe chi ti sta davanti."),
 S("monaco_guerriero_degli_elementi_2","monaco","Furia dei Quattro Venti",320,"fis",{pt:8},R("bersaglio",1,3,3),A("croce",1),1,{sub:"guerriero_degli_elementi",subName:"Guerriero degli Elementi",elem:"fulmine",push:1,conductive_bonus:0.25},"Scarichi energia in croce e spingi via i nemici."),
 S("monaco_guerriero_della_mano_aperta_1","monaco","Palmo Spingente",200,"fis",{pt:3},R("mischia",1,1,2),A("singolo"),1,{sub:"guerriero_della_mano_aperta",subName:"Guerriero della Mano Aperta",push:2,status:{id:"prono",chance:30}},"Una spinta a mano aperta che sbilancia il bersaglio."),
 S("monaco_guerriero_della_mano_aperta_2","monaco","Vibrazione Interna",330,"fis",{pt:8},R("mischia",1,1,2),A("singolo"),1.1,{sub:"guerriero_della_mano_aperta",subName:"Guerriero della Mano Aperta",status:{id:"fragilita",chance:60},mark:{dmgTaken:0.2,dur:2},never_miss:true},"Onda sorda nel corpo: il bersaglio subisce di più."),
 S("monaco_guerriero_della_misericordia_1","monaco","Mano che Conforta",210,"cura",{pt:3},R("bersaglio",0,1,2),A("singolo"),1,{sub:"guerriero_della_misericordia",subName:"Guerriero della Misericordia",cleanse:true},"Un tocco che cura un alleato e toglie il malessere."),
 S("monaco_guerriero_della_misericordia_2","monaco","Mano Spenta",300,"fis",{pt:6},R("mischia",1,1,2),A("singolo"),1.1,{sub:"guerriero_della_misericordia",subName:"Guerriero della Misericordia",elem:"ombra",status:{id:"debolezza",chance:50},hostile:true},"Un tocco d'ombra che svuota le forze del nemico."),
 S("monaco_via_del_corpo_spezzato_1","monaco","Dolore Restituito",210,"fis",{pt:3},R("mischia",1,1,2),A("singolo"),1,{sub:"via_del_corpo_spezzato",subName:"Via del Corpo Spezzato",status:{id:"sanguinamento",chance:45}},"Trasformi il dolore in un colpo che fa sanguinare."),
 S("monaco_via_del_corpo_spezzato_2","monaco","Rottura Finale",320,"fis",{pt:7},R("mischia",1,1,2),A("singolo"),1.2,{sub:"via_del_corpo_spezzato",subName:"Via del Corpo Spezzato",hits:2,critAdd:25,backBonus:0.2},"Due colpi disperati contro un nemico che non si aspetta nulla."),
 S("monaco_via_del_flusso_elementale_1","monaco","Essenza di Brina",200,"fis",{pt:3},R("mischia",1,1,2),A("singolo"),0.9,{sub:"via_del_flusso_elementale",subName:"Via del Flusso Elementale",elem:"gelo",status:{id:"rallentato",chance:55}},"Un colpo gelido che rallenta il bersaglio."),
 S("monaco_via_del_flusso_elementale_2","monaco","Fusione Fuoco e Vento",330,"fis",{pt:8},R("bersaglio",2,4,3),A("cerchio",1),1,{sub:"via_del_flusso_elementale",subName:"Via del Flusso Elementale",elem:"fiamma",leapTo:true,status:{id:"bruciatura",chance:50}},"Piombi sul nemico in una vampa che brucia l'area."),
 S("monaco_via_del_kensei_1","monaco","Taglio Affilato",220,"fis",{pt:4},R("mischia",1,2,2),A("linea",2),1.1,{sub:"via_del_kensei",subName:"Via del Kensei",critAdd:15,ignoreFacing:true},"Un affondo lungo che taglia in linea retta."),
 S("monaco_via_del_kensei_2","monaco","Lama che Non Sbaglia",330,"fis",{pt:7},R("mischia",1,1,2),A("singolo"),1.3,{sub:"via_del_kensei",subName:"Via del Kensei",never_miss:true,critAdd:25},"Un colpo preciso che non lascia scampo."),
 S("monaco_via_del_macigno_1","monaco","Scossone di Roccia",210,"fis",{pt:4},R("bersaglio",1,1,2),A("cerchio",1),0.8,{sub:"via_del_macigno",subName:"Via del Macigno",push:1,status:{id:"prono",chance:30}},"Pesti il suolo e fai barcollare chi ti è vicino, spinge di 1."),
 S("monaco_via_del_macigno_2","monaco","Terremoto del Monte",330,"fis",{pt:8},R("se",0,0,0),A("cerchio",2),1,{sub:"via_del_macigno",subName:"Via del Macigno",push:1,status:{id:"immobile",chance:35},buff:{def:0.15,dur:2}},"Il terreno trema: i nemici arretrano e tu resti saldo."),
 S("monaco_via_del_maestro_ubriaco_1","monaco","Barcollo Fatale",200,"fis",{pt:3},R("bersaglio",2,3,3),A("singolo"),0.9,{sub:"via_del_maestro_ubriaco",subName:"Via del Maestro Ubriaco",leapTo:true,status:{id:"prono",chance:25}},"Un'andatura storta che sorprende il bersaglio."),
 S("monaco_via_del_maestro_ubriaco_2","monaco","Frenesia Ebbra",300,"fis",{pt:6},R("mischia",1,1,2),A("singolo"),0.45,{sub:"via_del_maestro_ubriaco",subName:"Via del Maestro Ubriaco",hits:4,status:{id:"paura",chance:25}},"Una sequenza sconclusionata di colpi a raffica."),
 S("monaco_via_del_palmo_mortale_1","monaco","Palmo Necrotico",220,"fis",{pt:4},R("mischia",1,1,2),A("singolo"),1,{sub:"via_del_palmo_mortale",subName:"Via del Palmo Mortale",elem:"ombra",status:{id:"veleno",chance:50}},"Un tocco sui punti vitali che avvelena."),
 S("monaco_via_del_palmo_mortale_2","monaco","Marchio dell'Ora Ultima",340,"fis",{pt:7},R("bersaglio",1,2,3),A("singolo"),0.9,{sub:"via_del_palmo_mortale",subName:"Via del Palmo Mortale",mark:{dmgTaken:0.25,dur:2},status:{id:"marchio",chance:80},elem:"ombra"},"Segni un bersaglio: tutti lo feriranno di più."),
 S("monaco_via_del_se_astrale_1","monaco","Arti di Luce",220,"fis",{pt:4},R("mischia",1,2,2),A("linea",2),1,{sub:"via_del_se_astrale",subName:"Via del Sé Astrale",elem:"luce"},"Braccia di luce colpiscono oltre la tua portata."),
 S("monaco_via_del_se_astrale_2","monaco","Colosso dello Spirito",340,"fis",{pt:8},R("mischia",1,2,2),A("croce",1),1,{sub:"via_del_se_astrale",subName:"Via del Sé Astrale",elem:"luce",buff:{atk:0.15,def:0.1,dur:2}},"Il tuo spirito prende forma e colpisce attorno a te."),
 S("monaco_via_dell_anima_del_sole_1","monaco","Dardo d'Alba",210,"dist",{pt:3},R("bersaglio",2,4,4),A("singolo"),1.1,{sub:"via_dell_anima_del_sole",subName:"Via dell'Anima del Sole",elem:"luce"},"Un dardo di luce scagliato dal palmo."),
 S("monaco_via_dell_anima_del_sole_2","monaco","Esplosione Radiosa",330,"dist",{pt:8},R("bersaglio",2,4,4),A("cerchio",2),0.9,{sub:"via_dell_anima_del_sole",subName:"Via dell'Anima del Sole",elem:"luce",status:{id:"cecita",chance:40}},"Una sfera di luce che esplode e acceca."),
 S("monaco_via_dell_uragano_1","monaco","Turbine d'Asta",220,"fis",{pt:4},R("se",0,0,0),A("cerchio",1),0.8,{sub:"via_dell_uragano",subName:"Via dell'Uragano",hits:2},"Ruoti l'arma e colpisci chi ti circonda."),
 S("monaco_via_dell_uragano_2","monaco","Vento Tagliente",330,"fis",{pt:7},R("mischia",1,2,2),A("linea",3),1,{sub:"via_dell_uragano",subName:"Via dell'Uragano",elem:"fisico",push:1,critAdd:15},"Un fendente d'aria che taglia in lunghezza, spinge di 1."),
 S("monaco_via_della_giungla_1","monaco","Balzo del Predatore",210,"fis",{pt:3},R("bersaglio",2,4,3),A("singolo"),1,{sub:"via_della_giungla",subName:"Via della Giungla",leapTo:true,backBonus:0.2},"Un salto improvviso sul bersaglio."),
 S("monaco_via_della_giungla_2","monaco","Morso del Serpente",310,"fis",{pt:6},R("mischia",1,1,2),A("singolo"),0.7,{sub:"via_della_giungla",subName:"Via della Giungla",hits:2,status:{id:"veleno",chance:55}},"Due colpi fulminei che lasciano il veleno."),
 S("stregone_anima_del_mare_1","stregone","Spruzzo di Marea",210,"mag",{pm:3},R("bersaglio",1,4,4),A("cerchio",1),1,{sub:"anima_del_mare",subName:"Anima del Mare",elem:"gelo",push:1},"Un'onda d'acqua gelida che respinge."),
 S("stregone_anima_del_mare_2","stregone","Richiamo degli Abissi",320,"mag",{pm:8},R("bersaglio",1,4,4),A("cerchio",2),1,{sub:"anima_del_mare",subName:"Anima del Mare",elem:"gelo",status:{id:"rallentato",chance:60}},"Un vortice marino che rallenta chi vi cade dentro."),
 S("stregone_anima_divina_1","stregone","Raggio Consolante",210,"cura",{pm:4},R("bersaglio",0,4,4),A("singolo"),1.2,{sub:"anima_divina",subName:"Anima Divina",cleanse:true},"Un raggio che cura e libera da un malessere."),
 S("stregone_anima_divina_2","stregone","Ali Ultraterrene",330,"supp",{pm:7},R("se",0,0,0),A("cerchio",2),0,{sub:"anima_divina",subName:"Anima Divina",status:{id:"rigenerazione",chance:100},buff:{def:0.15,dur:3}},"Ali di luce avvolgono gli alleati vicini."),
 S("stregone_anima_verdeggiante_1","stregone","Radici Vincolanti",210,"mag",{pm:4},R("bersaglio",1,4,4),A("singolo"),0.8,{sub:"anima_verdeggiante",subName:"Anima Verdeggiante",status:{id:"immobile",chance:50},hostile:true},"Radici afferrano le gambe del bersaglio."),
 S("stregone_anima_verdeggiante_2","stregone","Fioritura Selvaggia",320,"supp",{pm:6},R("bersaglio",0,3,3),A("cerchio",2),0,{sub:"anima_verdeggiante",subName:"Anima Verdeggiante",status:{id:"rigenerazione",chance:100},buff:{def:0.1,dur:3}},"Un prato in fiore ristora gli alleati."),
 S("stregone_duellante_arcano_1","stregone","Colpo Incantato",220,"fis",{pm:4},R("mischia",1,1,2),A("singolo"),0.7,{sub:"duellante_arcano",subName:"Duellante Arcano",elem:"fulmine",hits:2},"Lama e incantesimo fusi in una sola mossa."),
 S("stregone_duellante_arcano_2","stregone","Turbine d'Argento",330,"fis",{pm:8},R("se",0,0,0),A("cerchio",1),0.7,{sub:"duellante_arcano",subName:"Duellante Arcano",elem:"luce",hits:3},"Una danza di lama che ferisce chi ti circonda."),
 S("stregone_magia_della_tempesta_1","stregone","Soffio di Tuono",220,"mag",{pm:4},R("bersaglio",1,4,4),A("linea",3),1.1,{sub:"magia_della_tempesta",subName:"Magia della Tempesta",elem:"fulmine",status:{id:"paralisi",chance:25}},"Una scarica che attraversa la linea."),
 S("stregone_magia_della_tempesta_2","stregone","Raffica Tonante",340,"mag",{pm:9},R("bersaglio",1,4,4),A("cerchio",2),1,{sub:"magia_della_tempesta",subName:"Magia della Tempesta",elem:"fulmine",push:2,conductive_bonus:0.25},"Vento e fulmini scagliano via i nemici."),
 S("stregone_magia_delle_ombre_1","stregone","Segugio dei Presagi",210,"mag",{pm:4},R("bersaglio",1,4,4),A("singolo"),1.2,{sub:"magia_delle_ombre",subName:"Magia delle Ombre",elem:"ombra",status:{id:"paura",chance:30}},"Un'ombra a quattro zampe attacca il bersaglio."),
 S("stregone_magia_delle_ombre_2","stregone","Scivolata Oscura",320,"mag",{pm:7},R("bersaglio",2,5,4),A("singolo"),1.2,{sub:"magia_delle_ombre",subName:"Magia delle Ombre",elem:"ombra",teleport:true,backBonus:0.3},"Ti sposti tra le ombre e colpisci alle spalle."),
 S("stregone_origine_del_sangue_corrotto_1","stregone","Sussurro Corrotto",210,"mag",{pm:4},R("bersaglio",1,4,4),A("singolo"),1,{sub:"origine_del_sangue_corrotto",subName:"Origine del Sangue Corrotto",elem:"ombra",status:{id:"debolezza",chance:55},hostile:true},"Una voce corrotta svuota le forze del nemico."),
 S("stregone_origine_del_sangue_corrotto_2","stregone","Corpo Condiviso",330,"mag",{pm:8},R("bersaglio",1,4,4),A("cerchio",1),1,{sub:"origine_del_sangue_corrotto",subName:"Origine del Sangue Corrotto",elem:"ombra",status:{id:"veleno",chance:55}},"Il sangue corrotto si diffonde tra i bersagli."),
 S("stregone_progenie_diabolica_1","stregone","Marchio del Contratto",220,"mag",{pm:4},R("bersaglio",1,4,4),A("singolo"),0.9,{sub:"progenie_diabolica",subName:"Progenie Diabolica",mark:{dmgTaken:0.2,dur:2},status:{id:"marchio",chance:75},elem:"fiamma"},"Un sigillo infernale marchia il bersaglio."),
 S("stregone_progenie_diabolica_2","stregone","Ali Infernali",340,"mag",{pm:8},R("bersaglio",2,5,5),A("cerchio",1),1.1,{sub:"progenie_diabolica",subName:"Progenie Diabolica",elem:"fiamma",leapTo:true,status:{id:"bruciatura",chance:45}},"Ali di fuoco ti portano a un attacco infuocato."),
 S("stregone_stirpe_cremisi_1","stregone","Rituale Emomantico",220,"mag",{pm:4},R("bersaglio",1,4,4),A("singolo"),1.1,{sub:"stirpe_cremisi",subName:"Stirpe Cremisi",elem:"ombra",status:{id:"sanguinamento",chance:55}},"Il sangue del nemico alimenta la tua magia."),
 S("stregone_stirpe_cremisi_2","stregone","Frenesia Cremisi",340,"mag",{pm:8},R("bersaglio",1,4,4),A("cerchio",1),0.6,{sub:"stirpe_cremisi",subName:"Stirpe Cremisi",elem:"ombra",hits:3,status:{id:"sanguinamento",chance:30}},"Una raffica di dardi rossi sul bersaglio."),
 S("stregone_stregoneria_aberrante_1","stregone","Dardo Psichico",210,"mag",{pm:3},R("bersaglio",1,4,4),A("singolo"),1.1,{sub:"stregoneria_aberrante",subName:"Stregoneria Aberrante",never_miss:true,elem:"ombra",ignoreFacing:true},"Un dardo mentale che non manca mai."),
 S("stregone_stregoneria_aberrante_2","stregone","Rivelazione nella Carne",330,"mag",{pm:8},R("bersaglio",1,4,4),A("cerchio",1),0.9,{sub:"stregoneria_aberrante",subName:"Stregoneria Aberrante",status:{id:"paura",chance:45},elem:"ombra",noLos:true},"La mente spezza la realtà e sparge il terrore."),
 S("stregone_stregoneria_del_sigillo_di_l_1","stregone","Incisione Arcana",220,"fis",{pm:4},R("mischia",1,1,2),A("singolo"),1.2,{sub:"stregoneria_del_sigillo_di_l",subName:"Stregoneria del Sigillo di Lama",elem:"luce",critAdd:15},"Un sigillo inciso sulla lama brucia il bersaglio."),
 S("stregone_stregoneria_del_sigillo_di_l_2","stregone","Lama Fluttuante",330,"mag",{pm:7},R("bersaglio",1,4,4),A("linea",3),0.6,{sub:"stregoneria_del_sigillo_di_l",subName:"Stregoneria del Sigillo di Lama",elem:"luce",hits:2},"Una lama sospesa trafigge in linea."),
 S("stregone_stregoneria_della_magia_selv_1","stregone","Ondata Selvatica",210,"mag",{pm:4},R("bersaglio",1,4,4),A("cerchio",1),1.1,{sub:"stregoneria_della_magia_selv",subName:"Stregoneria della Magia Selvaggia",elem:"fulmine",status:{id:"bruciatura",chance:30}},"Magia selvatica esplode con effetti incostanti."),
 S("stregone_stregoneria_della_magia_selv_2","stregone","Caos Controllato",330,"mag",{pm:8},R("bersaglio",2,5,5),A("cerchio",1),1,{sub:"stregoneria_della_magia_selv",subName:"Stregoneria della Magia Selvaggia",teleport:true,elem:"fiamma",status:{id:"paralisi",chance:30}},"Ti sposti nel caos e lasci un'onda di fuoco."),
 S("stregone_stregoneria_della_penombra_s_1","stregone","Zona di Penombra",210,"mag",{pm:4},R("bersaglio",1,4,4),A("cerchio",2),0.8,{sub:"stregoneria_della_penombra_s",subName:"Stregoneria della Penombra",elem:"ombra",status:{id:"cecita",chance:45}},"Una nebbia grigia acceca chi vi entra."),
 S("stregone_stregoneria_della_penombra_s_2","stregone","Fuoco Fatuo",320,"mag",{pm:7},R("bersaglio",1,4,4),A("cerchio",1),1.1,{sub:"stregoneria_della_penombra_s",subName:"Stregoneria della Penombra",elem:"ombra",status:{id:"silenzio",chance:45}},"Luci pallide che zittiscono i bersagli."),
 S("stregone_stregoneria_draconica_1","stregone","Alito Antico",220,"mag",{pm:5},R("bersaglio",1,4,4),A("cono",3),1.1,{sub:"stregoneria_draconica",subName:"Stregoneria Draconica",elem:"fiamma",status:{id:"bruciatura",chance:40}},"Un soffio di fuoco antico investe i bersagli."),
 S("stregone_stregoneria_draconica_2","stregone","Ali Squamose",340,"mag",{pm:8},R("bersaglio",2,5,5),A("cerchio",1),1.1,{sub:"stregoneria_draconica",subName:"Stregoneria Draconica",elem:"fiamma",leapTo:true,push:1},"Ali di drago ti portano in picchiata, spinge di 1."),
 S("stregone_stregoneria_meccanica_1","stregone","Bastione della Legge",210,"supp",{pm:4},R("bersaglio",0,3,3),A("cerchio",1),0,{sub:"stregoneria_meccanica",subName:"Stregoneria Meccanica",buff:{shield:0.25,dur:2},status:{id:"benedizione",chance:100}},"Una cupola d'ordine protegge gli alleati."),
 S("stregone_stregoneria_meccanica_2","stregone","Ingranaggio Dissolvente",330,"mag",{pm:8},R("bersaglio",1,4,4),A("singolo"),1.1,{sub:"stregoneria_meccanica",subName:"Stregoneria Meccanica",elem:"fisico",status:{id:"fragilita",chance:55}},"Un ingranaggio di forza che indebolisce le difese.")
);
TAC_PASSIVES.push(
 {id:"monaco_guerriero_d_ombra_p",job:"monaco",name:"Occhio Notturno",ap:200,gen:true,mulAtk:0.06,hit:6,sub:"guerriero_d_ombra",subName:"Guerriero d'Ombra",desc:"Nell'ombra miri meglio i punti scoperti: +6% attacco, +6% precisione"},
 {id:"monaco_guerriero_degli_elementi_p",job:"monaco",name:"Pelle Elementale",ap:220,gen:true,mulRsd:0.1,mulDef:0.05,sub:"guerriero_degli_elementi",subName:"Guerriero degli Elementi",desc:"Il corpo si adatta ai danni elementali: +5% difesa, +10% resistenza magica"},
 {id:"monaco_guerriero_della_mano_aperta_p",job:"monaco",name:"Corpo Integro",ap:230,gen:true,healAdd:0.08,mulDef:0.05,sub:"guerriero_della_mano_aperta",subName:"Guerriero della Mano Aperta",desc:"Il respiro ordinato ripara il corpo: +5% difesa, +8% cure"},
 {id:"monaco_guerriero_della_misericordia_p",job:"monaco",name:"Compassione Attiva",ap:220,gen:true,healAdd:0.1,mulRsd:0.05,sub:"guerriero_della_misericordia",subName:"Guerriero della Misericordia",desc:"Chi cura resiste meglio al dolore: +5% resistenza magica, +10% cure"},
 {id:"monaco_via_del_corpo_spezzato_p",job:"monaco",name:"Carne Ostinata",ap:230,gen:true,mulAtk:0.08,below:0.5,sub:"via_del_corpo_spezzato",subName:"Via del Corpo Spezzato",desc:"Più sei ferito, più colpisci duro."},
 {id:"monaco_via_del_flusso_elementale_p",job:"monaco",name:"Flusso Continuo",ap:220,gen:true,mulAtk:0.05,critAdd:6,sub:"via_del_flusso_elementale",subName:"Via del Flusso Elementale",desc:"Il ritmo non si spezza e i colpi trovano varchi: +5% attacco, +6% critico"},
 {id:"monaco_via_del_kensei_p",job:"monaco",name:"Mano di Lama",ap:210,gen:true,hit:8,critAdd:6,sub:"via_del_kensei",subName:"Via del Kensei",desc:"La mano diventa un'arma precisa: +8% precisione, +6% critico"},
 {id:"monaco_via_del_macigno_p",job:"monaco",name:"Pelle Rocciosa",ap:230,gen:true,mulDef:0.12,sub:"via_del_macigno",subName:"Via del Macigno",desc:"Il corpo duro come pietra assorbe i colpi."},
 {id:"monaco_via_del_maestro_ubriaco_p",job:"monaco",name:"Fortuna Ebbra",ap:210,gen:true,eva:8,critAdd:5,sub:"via_del_maestro_ubriaco",subName:"Via del Maestro Ubriaco",desc:"La sorte aiuta chi barcolla: +8% elusione, +5% critico"},
 {id:"monaco_via_del_palmo_mortale_p",job:"monaco",name:"Vitalità Rubata",ap:230,gen:true,healAdd:0.06,sub:"via_del_palmo_mortale",subName:"Via del Palmo Mortale",desc:"Ogni colpo ti ridà un po' di vita."},
 {id:"monaco_via_del_se_astrale_p",job:"monaco",name:"Volto Astrale",ap:220,gen:true,mulRsd:0.08,hit:5,sub:"via_del_se_astrale",subName:"Via del Sé Astrale",desc:"Lo sguardo spirituale rivela ogni mossa: +8% resistenza magica, +5% precisione"},
 {id:"monaco_via_dell_anima_del_sole_p",job:"monaco",name:"Aura Radiosa",ap:230,gen:true,mulRsd:0.08,eva:4,sub:"via_dell_anima_del_sole",subName:"Via dell'Anima del Sole",desc:"La luce attorno a te devia i colpi: +8% resistenza magica, +4% elusione"},
 {id:"monaco_via_dell_uragano_p",job:"monaco",name:"Presa dell'Uragano",ap:210,gen:true,mulAtk:0.06,eva:4,sub:"via_dell_uragano",subName:"Via dell'Uragano",desc:"Armi lunghe, ritmo veloce: +6% attacco, +4% elusione"},
 {id:"monaco_via_della_giungla_p",job:"monaco",name:"Passo Felino",ap:210,gen:true,eva:7,mulAtk:0.04,sub:"via_della_giungla",subName:"Via della Giungla",desc:"Passo leggero, schivata pronta: +4% attacco, +7% elusione"},
 {id:"stregone_anima_del_mare_p",job:"stregone",name:"Presenza Marina",ap:220,gen:true,mulRsd:0.08,mulMat:0.04,sub:"anima_del_mare",subName:"Anima del Mare",desc:"Ti protegge il mare ereditato: +8% resistenza magica, +4% magia"},
 {id:"stregone_anima_divina_p",job:"stregone",name:"Grazia Fortunata",ap:230,gen:true,healAdd:0.08,mulRsd:0.05,sub:"anima_divina",subName:"Anima Divina",desc:"La sorte divina ti sostiene: +5% resistenza magica, +8% cure"},
 {id:"stregone_anima_verdeggiante_p",job:"stregone",name:"Radice Antica",ap:210,gen:true,healAdd:0.06,mulDef:0.05,sub:"anima_verdeggiante",subName:"Anima Verdeggiante",desc:"La terra sotto di te ti sorregge: +5% difesa, +6% cure"},
 {id:"stregone_duellante_arcano_p",job:"stregone",name:"Passo del Duellante",ap:220,gen:true,hit:7,eva:4,sub:"duellante_arcano",subName:"Duellante Arcano",desc:"Danzi tra arma e magia: +7% precisione, +4% elusione"},
 {id:"stregone_magia_della_tempesta_p",job:"stregone",name:"Cuore Tempestoso",ap:230,gen:true,mulMat:0.06,mulRsd:0.04,sub:"magia_della_tempesta",subName:"Magia della Tempesta",desc:"La tempesta nel petto alimenta gli incantesimi."},
 {id:"stregone_magia_delle_ombre_p",job:"stregone",name:"Forza della Tomba",ap:230,gen:true,mulDef:0.06,below:0.5,mulRsd:0.06,sub:"magia_delle_ombre",subName:"Magia delle Ombre",desc:"Un'ombra ti tiene in piedi quando stai per cadere: +6% difesa, +6% resistenza magica"},
 {id:"stregone_origine_del_sangue_corrotto_p",job:"stregone",name:"Sangue Pesante",ap:220,gen:true,mulRsd:0.1,sub:"origine_del_sangue_corrotto",subName:"Origine del Sangue Corrotto",desc:"Il sangue antico ti difende dalla magia."},
 {id:"stregone_progenie_diabolica_p",job:"stregone",name:"Resistenza Infernale",ap:230,gen:true,mulRsd:0.06,mulMat:0.06,sub:"progenie_diabolica",subName:"Progenie Diabolica",desc:"Il fuoco di famiglia ti protegge e potenzia: +6% resistenza magica, +6% magia"},
 {id:"stregone_stirpe_cremisi_p",job:"stregone",name:"Sangue Cremisi",ap:220,gen:true,healAdd:0.08,mulMat:0.05,sub:"stirpe_cremisi",subName:"Stirpe Cremisi",desc:"Il sangue ti ridà vigore: +5% magia, +8% cure"},
 {id:"stregone_stregoneria_aberrante_p",job:"stregone",name:"Difese Psioniche",ap:220,gen:true,mulRsd:0.1,mulMat:0.03,sub:"stregoneria_aberrante",subName:"Stregoneria Aberrante",desc:"Resisti agli assalti mentali: +10% resistenza magica, +3% magia"},
 {id:"stregone_stregoneria_del_sigillo_di_l_p",job:"stregone",name:"Sigillo Perfetto",ap:230,gen:true,mulAtk:0.06,hit:6,sub:"stregoneria_del_sigillo_di_l",subName:"Stregoneria del Sigillo di Lama",desc:"Il sigillo guida ogni colpo: +6% attacco, +6% precisione"},
 {id:"stregone_stregoneria_della_magia_selv_p",job:"stregone",name:"Fortuna Capricciosa",ap:220,gen:true,critAdd:10,eva:4,sub:"stregoneria_della_magia_selv",subName:"Stregoneria della Magia Selvaggia",desc:"La sorte ti sorride a caso: +4% elusione, +10% critico"},
 {id:"stregone_stregoneria_della_penombra_s_p",job:"stregone",name:"Affinità con la Penombra",ap:220,gen:true,mulRsd:0.07,eva:5,sub:"stregoneria_della_penombra_s",subName:"Stregoneria della Penombra",desc:"La penombra ti nasconde: +7% resistenza magica, +5% elusione"},
 {id:"stregone_stregoneria_draconica_p",job:"stregone",name:"Scaglie Draconiche",ap:230,gen:true,mulDef:0.08,mulRsd:0.05,sub:"stregoneria_draconica",subName:"Stregoneria Draconica",desc:"Scaglie leggere ti proteggono: +8% difesa, +5% resistenza magica"},
 {id:"stregone_stregoneria_meccanica_p",job:"stregone",name:"Ordine Ristabilito",ap:230,gen:true,mulDef:0.07,mulRsd:0.05,sub:"stregoneria_meccanica",subName:"Stregoneria Meccanica",desc:"L'ordine arcano sorregge il tuo corpo: +7% difesa, +5% resistenza magica"}
);

// Mestieri avanzati homebrew 1: Mago della Morte, Eretico Sacro, Vincolato dai Desideri, Cultista di Sangue, Strega, Inquisitore (originali Mythrender)
Object.assign(TAC_JOBS,{
  mago_della_morte:{name:"Mago della Morte",from:"Mago della Morte",adv:["mago","ladro"],role:"Magia d'ombra/negromanzia",res:"pm",mov:4,jmp:2,spd:1,hp:0.95,atk:0.9,mat:1.3,def:0.85,rsd:1.2,weapons:["pugnale","bastone"],armor:["stoffa","leggera"]},
  eretico_sacro:{name:"Eretico Sacro",from:"Eretico Sacro",adv:["chierico","barbaro"],role:"Rituali a sacrificio/supporto",res:"pm",mov:4,jmp:2,spd:1,hp:1.1,atk:0.95,mat:1.15,def:1.0,rsd:1.2,weapons:["mazza","pugnale"],armor:["leggera","media"]},
  vincolato_dai_desideri:{name:"Vincolato dai Desideri",from:"Vincolato dai Desideri",adv:["stregone","druido"],role:"Magia elementale/patti",res:"pm",mov:4,jmp:2,spd:1,hp:1.0,atk:0.9,mat:1.3,def:0.9,rsd:1.2,weapons:["bastone","pugnale"],armor:["stoffa","leggera"]},
  cultista_di_sangue:{name:"Cultista di Sangue",from:"Cultista di Sangue",adv:["barbaro","warlock"],role:"Mischia a sangue/patti",res:"pt",mov:4,jmp:2,spd:1,hp:1.2,atk:1.15,mat:0.9,def:1.0,rsd:0.9,weapons:["spada","ascia","pugnale"],armor:["leggera","media"]},
  strega:{name:"Strega",from:"Strega",adv:["bardo","artificiere"],role:"Maledizioni/pozioni",res:"pm",mov:4,jmp:2,spd:1,hp:0.95,atk:0.8,mat:1.3,def:0.85,rsd:1.25,weapons:["bastone","pugnale"],armor:["stoffa"]},
  inquisitore:{name:"Inquisitore",from:"Inquisitore",adv:["guerriero","ranger"],role:"Giudizio/mischia tenace",res:"pt",mov:4,jmp:2,spd:1,hp:1.15,atk:1.15,mat:0.9,def:1.1,rsd:1.0,weapons:["spada","mazza","lancia"],armor:["media","pesante"]}
});
Object.assign(TAC_JOB_KIND_ADV,{mago_della_morte:["magic",1,4],eretico_sacro:["magic",1,4],vincolato_dai_desideri:["magic",1,4],cultista_di_sangue:["melee",1,1],strega:["magic",1,4],inquisitore:["melee",1,1]});
Object.assign(TAC_PROFILE_ADV,{mago_della_morte:"aggressivo",eretico_sacro:"aggressivo",vincolato_dai_desideri:"aggressivo",cultista_di_sangue:"aggressivo",strega:"aggressivo",inquisitore:"aggressivo"});
Object.assign(TAC_CLASS_TO_JOB,{"Mago della Morte":"mago","Eretico Sacro":"chierico","Vincolato dai Desideri":"stregone","Cultista di Sangue":"barbaro","Strega":"druido","Inquisitore":"guerriero"});

TAC_SKILLS.push(
 // Mago della Morte
 S("mago_della_morte_tocco_gelido","mago_della_morte","Tocco di Sepolcro",160,"mag",{pm:3},R("bersaglio",1,3,4),A("singolo"),1.3,{elem:"ombra"},"Un dito di gelo funebre che brucia dentro."),
 S("mago_della_morte_sussurro_ossa","mago_della_morte","Sussurro delle Ossa",170,"mag",{pm:3},R("bersaglio",1,4,4),A("singolo"),0.8,{elem:"ombra",status:{id:"debolezza",chance:45},hostile:true},"Voci di ossa che svuotano le braccia."),
 S("mago_della_morte_raccolto_ombre","mago_della_morte","Raccolto d'Ombre",190,"mag",{pm:5},R("bersaglio",1,4,4),A("cerchio",1),1.0,{elem:"ombra",status:{id:"sanguinamento",chance:30}},"Ombre mietono in cerchio chi è troppo vicino."),
 S("mago_della_morte_sudario","mago_della_morte","Sudario Funebre",200,"supp",{pm:4},R("se",0,0,0),A("cerchio",1),0,{buff:{def:0.2,shield:0.2,dur:2}},"Un sudario di nebbia copre te e chi ti sta accanto."),
 S("mago_della_morte_falce_silenzio","mago_della_morte","Falce del Silenzio",250,"mag",{pm:8},R("linea",1,3,3),A("linea",3),1.3,{elem:"ombra",status:{id:"silenzio",chance:35}},"Un arco di buio taglia la fila e ammutolisce."),

 // Eretico Sacro
 S("eretico_sacro_preghiera_storta","eretico_sacro","Preghiera Storta",160,"mag",{pm:3},R("bersaglio",1,4,4),A("singolo"),1.25,{elem:"fiamma"},"Una preghiera al contrario che brucia il bersaglio."),
 S("eretico_sacro_cicatrice_rituale","eretico_sacro","Cicatrice Rituale",170,"supp",{pm:3},R("se",0,0,0),A("singolo"),0,{buff:{atk:0.25,dur:2}},"Ti incidi un segno: più forza, per un po'."),
 S("eretico_sacro_voto_spezzato","eretico_sacro","Voto Spezzato",190,"mag",{pm:4},R("bersaglio",1,3,4),A("singolo"),0.9,{elem:"ombra",status:{id:"fragilita",chance:45},hostile:true},"Rompi un giuramento davanti al nemico e lo rendi fragile."),
 S("eretico_sacro_litania","eretico_sacro","Litania Eretica",200,"mag",{pm:5},R("bersaglio",1,4,4),A("cerchio",1),0.95,{elem:"fiamma",status:{id:"bruciatura",chance:30}},"Un canto proibito accende il terreno."),
 S("eretico_sacro_anatema","eretico_sacro","Condanna Blasfema",250,"mag",{pm:8},R("bersaglio",1,4,4),A("singolo"),1.6,{elem:"ombra",status:{id:"debolezza",chance:50}},"Una condanna a voce alta che schianta il bersaglio."),

 // Vincolato dai Desideri
 S("vincolato_dai_desideri_desiderio_ardente","vincolato_dai_desideri","Desiderio Ardente",160,"mag",{pm:3},R("bersaglio",1,4,4),A("singolo"),1.2,{elem:"fiamma",status:{id:"bruciatura",chance:25}},"Chiedi fuoco e il fuoco arriva."),
 S("vincolato_dai_desideri_voto_esaudito","vincolato_dai_desideri","Voto Esaudito",170,"supp",{pm:3},R("bersaglio",0,3,3),A("singolo"),0,{buff:{atk:0.2,def:0.1,dur:2}},"Un desiderio espresso per un alleato si avvera."),
 S("vincolato_dai_desideri_prezzo_patto","vincolato_dai_desideri","Prezzo del Patto",190,"mag",{pm:4},R("bersaglio",1,4,4),A("singolo"),0.9,{elem:"luce",mark:{dmgTaken:0.2,dur:2}},"Il nemico deve qualcosa al patto: subisce il 20% di danni in più per 2 turni."),
 S("vincolato_dai_desideri_tre_richieste","vincolato_dai_desideri","Tre Richieste",200,"mag",{pm:6},R("bersaglio",1,4,4),A("singolo"),0.6,{hits:3},"Tre desideri in fila, tre schegge di potere."),
 S("vincolato_dai_desideri_esaudimento","vincolato_dai_desideri","Esaudimento Finale",250,"mag",{pm:10},R("bersaglio",1,4,4),A("cerchio",2),1.2,{elem:"luce",critAdd:20},"L'ultimo desiderio cade come un sole piccolo."),

 // Cultista di Sangue
 S("cultista_di_sangue_taglio_rituale","cultista_di_sangue","Taglio Rituale",160,"fis",{pt:2},R("mischia",1,1,2),A("singolo"),1.2,{status:{id:"sanguinamento",chance:30}},"Un colpo che apre la ferita giusta."),
 S("cultista_di_sangue_patto_cremisi","cultista_di_sangue","Patto Cremisi",170,"supp",{pt:3},R("se",0,0,0),A("singolo"),0,{buff:{atk:0.3,def:-0.1,dur:2}},"Offri sangue in cambio di forza: più attacco, meno difesa."),
 S("cultista_di_sangue_legame_emorragico","cultista_di_sangue","Legame Emorragico",190,"fis",{pt:4},R("bersaglio",1,3,4),A("singolo"),0.7,{status:{id:"sanguinamento",chance:70},hostile:true},"Un filo di sangue lega la vittima e la dissangua."),
 S("cultista_di_sangue_salasso","cultista_di_sangue","Salasso",200,"fis",{pt:4},R("mischia",1,1,2),A("singolo"),1.4,{status:{id:"debolezza",chance:30}},"Colpo profondo che toglie fiato e forza."),
 S("cultista_di_sangue_cerimonia","cultista_di_sangue","Cerimonia Cruenta",250,"fis",{pt:8},R("se",0,0,0),A("cerchio",1),1.1,{status:{id:"sanguinamento",chance:55}},"Una danza di lame che macchia di rosso chi ti circonda."),

 // Strega
 S("strega_malocchio","strega","Malocchio",160,"mag",{pm:2},R("bersaglio",1,4,4),A("singolo"),0.8,{elem:"ombra",status:{id:"debolezza",chance:45},hostile:true},"Uno sguardo storto che porta sfortuna."),
 S("strega_filtro_fumante","strega","Filtro Fumante",170,"cura",{pm:3},R("bersaglio",0,3,3),A("singolo"),0.8,{},"Un filtro tiepido che rimargina i tagli."),
 S("strega_ragnatela","strega","Ragnatela di Capelli",190,"mag",{pm:4},R("bersaglio",1,4,4),A("singolo"),0.5,{status:{id:"immobile",chance:55},hostile:true},"Fili sottili tengono il bersaglio fermo."),
 S("strega_brodo_velenoso","strega","Brodo Velenoso",200,"mag",{pm:5},R("bersaglio",1,4,4),A("cerchio",1),0.8,{status:{id:"veleno",chance:60}},"Un calderone rovesciato a distanza, vapori compresi."),
 S("strega_sabba","strega","Sabba",250,"mag",{pm:9},R("bersaglio",1,4,4),A("cerchio",2),1.0,{elem:"ombra",status:{id:"paura",chance:40},hostile:true},"Risate nel buio: chi ascolta scappa."),

 // Inquisitore
 S("inquisitore_giudizio","inquisitore","Colpa Pronunciata",160,"fis",{pt:2},R("mischia",1,1,2),A("singolo"),0.9,{mark:{dmgTaken:0.15,dur:2}},"Pronunci la colpa e il colpo la segna: subisce il 15% di danni in più per 2 turni."),
 S("inquisitore_interrogatorio","inquisitore","Interrogatorio",170,"fis",{pt:3},R("mischia",1,1,2),A("singolo"),0.8,{status:{id:"paura",chance:45},hostile:true},"Domande secche e uno sguardo che fa tremare."),
 S("inquisitore_sentenza","inquisitore","Sentenza",190,"fis",{pt:4},R("mischia",1,1,2),A("singolo"),1.5,{},"Un fendente senza appello."),
 S("inquisitore_catene","inquisitore","Catene del Tribunale",200,"fis",{pt:4},R("bersaglio",1,3,4),A("singolo"),0.5,{status:{id:"immobile",chance:55},hostile:true},"Catene d'acciaio inchiodano il condannato."),
 S("inquisitore_rogo_giusto","inquisitore","Rogo Giusto",250,"fis",{pt:8},R("mischia",1,1,2),A("singolo"),1.7,{elem:"fiamma",status:{id:"bruciatura",chance:50}},"La pena eseguita col fuoco, senza fretta."),

 // ---- Sottoclassi: Mago della Morte
 S("mago_della_morte_araldo_del_trapasso_1","mago_della_morte","Voce dei Morenti",220,"cura",{pm:4},R("bersaglio",0,3,4),A("singolo"),0.9,{cleanse:true,sub:"araldo_del_trapasso",subName:"Araldo del Trapasso"},"Una parola all'orecchio richiama chi stava per cadere."),
 S("mago_della_morte_araldo_del_trapasso_2","mago_della_morte","Presagio Funesto",280,"mag",{pm:4},R("bersaglio",1,4,4),A("singolo"),0.6,{elem:"ombra",mark:{dmgTaken:0.25,dur:2},hostile:true,sub:"araldo_del_trapasso",subName:"Araldo del Trapasso"},"Annunci la fine del bersaglio: subisce il 25% di danni in più per 2 turni."),
 S("mago_della_morte_mietitore_d_anime_1","mago_della_morte","Falce d'Anime",220,"mag",{pm:3},R("mischia",1,1,2),A("singolo"),1.4,{elem:"ombra",backBonus:0.3,sub:"mietitore_d_anime",subName:"Mietitore d'Anime"},"Un taglio d'ombra, più crudele alle spalle."),
 S("mago_della_morte_mietitore_d_anime_2","mago_della_morte","Uscita dalla Lapide",300,"mag",{pm:6},R("bersaglio",2,4,4),A("singolo"),0.9,{elem:"ombra",teleport:true,sub:"mietitore_d_anime",subName:"Mietitore d'Anime"},"Sparisci in una lapide e compari dietro il nemico."),
 S("mago_della_morte_necromante_1","mago_della_morte","Scheletri in Marcia",220,"mag",{pm:5},R("bersaglio",1,4,4),A("cerchio",1),0.7,{elem:"ombra",status:{id:"paura",chance:40},hostile:true,sub:"necromante",subName:"Custode delle Ossa"},"Ossa si rialzano e spaventano chi è vicino."),
 S("mago_della_morte_necromante_2","mago_della_morte","Corpo Raccolto",300,"supp",{pm:6},R("se",0,0,0),A("cerchio",1),0,{buff:{def:0.15,shield:0.3,dur:2},status:{id:"rigenerazione",chance:100},sub:"necromante",subName:"Custode delle Ossa"},"Rivesti te e gli alleati vicini di ossa e carne rubata."),

 // ---- Eretico Sacro
 S("eretico_sacro_santuario_del_sangue_1","eretico_sacro","Offerta di Sangue",220,"supp",{pm:3},R("bersaglio",0,3,4),A("singolo"),0,{buff:{shield:0.3,def:0.1,dur:2},sub:"santuario_del_sangue",subName:"Santuario del Sangue"},"Doni parte della tua vita come scudo a un alleato."),
 S("eretico_sacro_santuario_del_sangue_2","eretico_sacro","Fonte Cremisi",300,"cura",{pm:5},R("bersaglio",0,3,4),A("cerchio",1),0.8,{status:{id:"rigenerazione",chance:100},sub:"santuario_del_sangue",subName:"Santuario del Sangue"},"Una fonte rossa cura e continua a curare."),
 S("eretico_sacro_santuario_del_silenzio_1","eretico_sacro","Voto Muto",220,"mag",{pm:3},R("bersaglio",1,3,4),A("singolo"),0.7,{elem:"ombra",status:{id:"silenzio",chance:60},hostile:true,sub:"santuario_del_silenzio",subName:"Santuario del Silenzio"},"Un voto senza parole che toglie la voce al nemico."),
 S("eretico_sacro_santuario_del_silenzio_2","eretico_sacro","Zona di Quiete",290,"supp",{pm:5},R("bersaglio",1,4,4),A("cerchio",2),0,{status:{id:"silenzio",chance:50},hostile:true,sub:"santuario_del_silenzio",subName:"Santuario del Silenzio"},"Cala un silenzio denso: i lanciatori ammutoliscono."),
 S("eretico_sacro_santuario_delle_ceneri_1","eretico_sacro","Cenere Ardente",220,"mag",{pm:2},R("bersaglio",1,4,4),A("singolo"),1.2,{elem:"ombra",status:{id:"bruciatura",chance:35},sub:"santuario_delle_ceneri",subName:"Santuario delle Ceneri"},"Brace nera lanciata dritta sul nemico."),
 S("eretico_sacro_santuario_delle_ceneri_2","eretico_sacro","Rinascita di Cenere",340,"supp",{pm:9},R("bersaglio",0,2,3),A("singolo"),0,{revive:0.25,sub:"santuario_delle_ceneri",subName:"Santuario delle Ceneri"},"Dalla cenere un caduto si rialza con un quarto dei PF."),

 // ---- Vincolato dai Desideri
 S("vincolato_dai_desideri_vincolo_del_fuoco_1","vincolato_dai_desideri","Sangue d'Efrite",220,"mag",{pm:4},R("bersaglio",1,4,4),A("cerchio",1),0.9,{elem:"fiamma",status:{id:"bruciatura",chance:40},sub:"vincolo_del_fuoco",subName:"Vincolo del Fuoco"},"Una vampata di sangue ardente dal patto."),
 S("vincolato_dai_desideri_vincolo_del_fuoco_2","vincolato_dai_desideri","Veste Ardente",290,"supp",{pm:5},R("se",0,0,0),A("singolo"),0,{buff:{atk:0.25,rsd:0.15,dur:3},sub:"vincolo_del_fuoco",subName:"Vincolo del Fuoco"},"Il fuoco ti avvolge: più attacco e più resistenza alla magia."),
 S("vincolato_dai_desideri_vincolo_dell_aria_1","vincolato_dai_desideri","Folata di Djinn",220,"mag",{pm:3},R("linea",1,3,3),A("linea",3),0.9,{elem:"fulmine",push:2,sub:"vincolo_dell_aria",subName:"Vincolo dell'Aria"},"Un vento carico spinge indietro di 2 celle la fila di nemici."),
 S("vincolato_dai_desideri_vincolo_dell_aria_2","vincolato_dai_desideri","Soffio Veloce",280,"supp",{pm:4},R("se",0,0,0),A("singolo"),0,{status:{id:"accelerato",chance:100},buff:{atk:0.1,dur:2},sub:"vincolo_dell_aria",subName:"Vincolo dell'Aria"},"Una folata ti porta via veloce."),
 S("vincolato_dai_desideri_vincolo_della_terra_1","vincolato_dai_desideri","Carne di Roccia",220,"supp",{pm:4},R("se",0,0,0),A("singolo"),0,{buff:{def:0.3,rsd:0.1,dur:2},sub:"vincolo_della_terra",subName:"Vincolo della Terra"},"La pelle diventa roccia per qualche turno."),
 S("vincolato_dai_desideri_vincolo_della_terra_2","vincolato_dai_desideri","Frana",300,"mag",{pm:6},R("bersaglio",1,4,4),A("cerchio",1),1.0,{elem:"fisico",status:{id:"prono",chance:40},hostile:true,sub:"vincolo_della_terra",subName:"Vincolo della Terra"},"Un pezzo di costone cade sul gruppo."),

 // ---- Cultista di Sangue
 S("cultista_di_sangue_rito_del_legame_1","cultista_di_sangue","Catena Cremisi",220,"fis",{pt:3},R("bersaglio",1,4,4),A("singolo"),0.7,{status:{id:"immobile",chance:55},hostile:true,sub:"rito_del_legame",subName:"Rito del Legame"},"Una catena di sangue lega il nemico al suolo."),
 S("cultista_di_sangue_rito_del_legame_2","cultista_di_sangue","Marchio di Sangue",290,"fis",{pt:4},R("bersaglio",1,4,4),A("singolo"),0.6,{mark:{dmgTaken:0.25,dur:3},hostile:true,sub:"rito_del_legame",subName:"Rito del Legame"},"Segni la preda: subisce il 25% di danni in più per 3 turni."),
 S("cultista_di_sangue_rito_della_comunione_1","cultista_di_sangue","Calice Condiviso",220,"cura",{pt:4},R("bersaglio",0,3,4),A("singolo"),0.9,{sub:"rito_della_comunione",subName:"Rito della Comunione"},"Un sorso dal calice rimargina un alleato."),
 S("cultista_di_sangue_rito_della_comunione_2","cultista_di_sangue","Vena Aperta",290,"supp",{pt:4},R("bersaglio",0,3,4),A("cerchio",1),0,{buff:{atk:0.2,def:0.15,dur:2},sub:"rito_della_comunione",subName:"Rito della Comunione"},"Il sangue condiviso rinforza gli alleati vicini al bersaglio."),
 S("cultista_di_sangue_rito_della_furia_1","cultista_di_sangue","Lama Cruenta",220,"fis",{pt:3},R("mischia",1,1,2),A("singolo"),0.6,{hits:2,status:{id:"sanguinamento",chance:30},sub:"rito_della_furia",subName:"Rito della Furia"},"Due colpi veloci, entrambi dentro la carne."),
 S("cultista_di_sangue_rito_della_furia_2","cultista_di_sangue","Frenesia Emorragica",310,"fis",{pt:6},R("bersaglio",2,4,4),A("singolo"),1.3,{leapTo:true,critAdd:15,sub:"rito_della_furia",subName:"Rito della Furia"},"Ti butti sulla preda, guidato dall'odore del sangue."),

 // ---- Strega
 S("strega_sentiero_del_bosco_nero_1","strega","Radici Corrotte",220,"mag",{pm:3},R("bersaglio",1,4,4),A("singolo"),0.8,{status:{id:"veleno",chance:55},sub:"sentiero_del_bosco_nero",subName:"Sentiero del Bosco Nero"},"Radici scure salgono dal suolo e avvelenano."),
 S("strega_sentiero_del_bosco_nero_2","strega","Spine Nascoste",290,"mag",{pm:5},R("bersaglio",1,3,4),A("cerchio",1),0.9,{elem:"fisico",status:{id:"sanguinamento",chance:40},sub:"sentiero_del_bosco_nero",subName:"Sentiero del Bosco Nero"},"Spine sbucano di colpo sotto i piedi nemici."),
 S("strega_sentiero_del_calderone_1","strega","Pozione di Vigore",220,"supp",{pm:3},R("bersaglio",0,3,3),A("singolo"),0,{buff:{atk:0.2,def:0.1,dur:3},sub:"sentiero_del_calderone",subName:"Sentiero del Calderone"},"Un'ampolla verde che dà nerbo per qualche turno."),
 S("strega_sentiero_del_calderone_2","strega","Ricetta Proibita",300,"mag",{pm:6},R("bersaglio",1,4,4),A("cerchio",1),1.0,{elem:"fiamma",status:{id:"bruciatura",chance:40},sub:"sentiero_del_calderone",subName:"Sentiero del Calderone"},"Un'ampolla che non andava aperta."),
 S("strega_sentiero_della_soglia_1","strega","Passo di Soglia",220,"mag",{pm:4},R("bersaglio",2,4,4),A("singolo"),0.8,{elem:"ombra",teleport:true,sub:"sentiero_della_soglia",subName:"Sentiero della Soglia"},"Attraversi una porta che non c'è e colpisci all'uscita."),
 S("strega_sentiero_della_soglia_2","strega","Presagio del Confine",280,"supp",{pm:4},R("bersaglio",0,3,4),A("singolo"),0,{buff:{rsd:0.25,dur:2},status:{id:"benedizione",chance:100},sub:"sentiero_della_soglia",subName:"Sentiero della Soglia"},"Vedi il colpo prima che parta e avvisi un alleato."),

 // ---- Inquisitore
 S("inquisitore_ordine_del_sigillo_1","inquisitore","Sigillo Rivelatore",220,"fis",{pt:3},R("bersaglio",1,4,4),A("singolo"),0.5,{mark:{dmgTaken:0.25,dur:3},hostile:true,sub:"ordine_del_sigillo",subName:"Ordine del Sigillo"},"Imprimi un sigillo sul bersaglio: subisce il 25% di danni in più per 3 turni."),
 S("inquisitore_ordine_del_sigillo_2","inquisitore","Bugia Smascherata",290,"fis",{pt:4},R("bersaglio",1,3,4),A("singolo"),0.6,{status:{id:"debolezza",chance:55},hostile:true,sub:"ordine_del_sigillo",subName:"Ordine del Sigillo"},"Leggi la bugia nello sguardo e il nemico cede."),
 S("inquisitore_ordine_della_confessione_1","inquisitore","Deponi le Armi",220,"fis",{pt:3},R("bersaglio",1,3,4),A("singolo"),0.4,{status:{id:"debolezza",chance:65},hostile:true,sub:"ordine_della_confessione",subName:"Ordine della Confessione"},"Una parola calma che fa cadere le braccia."),
 S("inquisitore_ordine_della_confessione_2","inquisitore","Compassione del Giudice",290,"cura",{pt:4},R("bersaglio",0,3,4),A("singolo"),0.9,{cleanse:true,sub:"ordine_della_confessione",subName:"Ordine della Confessione"},"Perdono che cura e scioglie i mali."),
 S("inquisitore_ordine_della_lama_1","inquisitore","Lama del Verdetto",220,"fis",{pt:3},R("mischia",1,1,2),A("singolo"),1.2,{critAdd:15,sub:"ordine_della_lama",subName:"Ordine della Lama"},"Il verdetto guida la lama dove fa più male."),
 S("inquisitore_ordine_della_lama_2","inquisitore","Caccia Instancabile",310,"fis",{pt:5},R("bersaglio",2,4,4),A("singolo"),1.3,{leapTo:true,mark:{dmgTaken:0.15,dur:2},sub:"ordine_della_lama",subName:"Ordine della Lama"},"Non perdi mai la traccia: arrivi, colpisci e il bersaglio subisce il 15% di danni in più per 2 turni.")
);

TAC_REACTIONS.push(
 {id:"mago_della_morte_r_ultimo_respiro",job:"mago_della_morte",name:"Ultimo Respiro",ap:190,chance:25,magReduce:0.4,desc:"Assorbi parte dell'incantesimo con un soffio gelido."},
 {id:"eretico_sacro_r_martirio",job:"eretico_sacro",name:"Martirio Pronto",ap:190,chance:25,heal:0.1,desc:"Una ferita ricevuta diventa un po' di vita."},
 {id:"vincolato_dai_desideri_r_clausola",job:"vincolato_dai_desideri",name:"Clausola Salvifica",ap:190,chance:25,dodge:true,desc:"Il patto ti concede uno scarto all'ultimo istante."},
 {id:"cultista_di_sangue_r_ferita_restituita",job:"cultista_di_sangue",name:"Ferita Restituita",ap:190,chance:30,pow:0.8,desc:"Chi ti ferisce in mischia riceve il suo sangue indietro."},
 {id:"strega_r_fattura_ritorno",job:"strega",name:"Fattura di Ritorno",ap:190,chance:25,magReduce:0.4,desc:"Rimandi indietro parte della magia ricevuta."},
 {id:"inquisitore_r_replica",job:"inquisitore",name:"Replica Fulminea",ap:190,chance:30,pow:0.8,desc:"Rispondi a un attacco in mischia con un colpo secco."}
);

TAC_PASSIVES.push(
 {id:"mago_della_morte_p_occhio_sepolcro",job:"mago_della_morte",name:"Occhio del Sepolcro",ap:190,gen:true,mulMat:0.08,critAdd:6,desc:"Vedi dove la vita si spegne: +8% magia, +6% critico"},
 {id:"eretico_sacro_p_fede_ferita",job:"eretico_sacro",name:"Fede Ferita",ap:190,gen:true,below:0.5,mulAtk:0.1,mulMat:0.1,desc:"Ferito, la fede diventa rabbia: +10% attacco, +10% magia sotto metà PF"},
 {id:"vincolato_dai_desideri_p_sigillo_lampada",job:"vincolato_dai_desideri",name:"Sigillo di Lampada",ap:190,gen:true,mulMat:0.08,hit:6,desc:"Il sigillo della lampada guida il patto: +8% magia, +6% precisione"},
 {id:"cultista_di_sangue_p_fame",job:"cultista_di_sangue",name:"Fame di Sangue",ap:190,gen:true,below:0.5,mulAtk:0.12,critAdd:6,desc:"Il sangue perso ti rende feroce: +12% attacco, +6% critico sotto metà PF"},
 {id:"strega_p_erbe_mestiere",job:"strega",name:"Erbe del Mestiere",ap:190,gen:true,healAdd:0.1,mulMat:0.06,desc:"Erbe scelte con cura: +6% magia, +10% cure"},
 {id:"inquisitore_p_occhio_tribunale",job:"inquisitore",name:"Occhio del Tribunale",ap:190,gen:true,hit:8,critAdd:5,desc:"Non sbagli bersaglio: +8% precisione, +5% critico"},

 {id:"mago_della_morte_araldo_del_trapasso_p",job:"mago_della_morte",name:"Ultime Parole",ap:240,gen:true,healAdd:0.1,eva:4,desc:"Chi cade ti insegna a sfuggire: +10% cure, +4% elusione",sub:"araldo_del_trapasso",subName:"Araldo del Trapasso"},
 {id:"mago_della_morte_mietitore_d_anime_p",job:"mago_della_morte",name:"Lama che Ruba",ap:240,gen:true,critAdd:8,hit:5,desc:"Ogni taglio trova la vena giusta: +5% precisione, +8% critico",sub:"mietitore_d_anime",subName:"Mietitore d'Anime"},
 {id:"mago_della_morte_necromante_p",job:"mago_della_morte",name:"Corpo Rimesso Insieme",ap:240,gen:true,mulDef:0.06,mulRsd:0.08,desc:"Ossa e tendini aggiunti ti rendono solido: +6% difesa, +8% resistenza magica",sub:"necromante",subName:"Custode delle Ossa"},
 {id:"eretico_sacro_santuario_del_sangue_p",job:"eretico_sacro",name:"Rito del Sangue",ap:240,gen:true,healAdd:0.1,mulDef:0.04,desc:"Il sacrificio ti tempra: +4% difesa, +10% cure",sub:"santuario_del_sangue",subName:"Santuario del Sangue"},
 {id:"eretico_sacro_santuario_del_silenzio_p",job:"eretico_sacro",name:"Presenza Silenziosa",ap:240,gen:true,eva:8,desc:"Chi tace non si fa notare: +8% elusione",sub:"santuario_del_silenzio",subName:"Santuario del Silenzio"},
 {id:"eretico_sacro_santuario_delle_ceneri_p",job:"eretico_sacro",name:"Terra Bruciata",ap:240,gen:true,mulRsd:0.08,healAdd:0.08,desc:"La cenere ti protegge: +8% resistenza magica, +8% cure",sub:"santuario_delle_ceneri",subName:"Santuario delle Ceneri"},
 {id:"vincolato_dai_desideri_vincolo_del_fuoco_p",job:"vincolato_dai_desideri",name:"Brace nelle Vene",ap:240,gen:true,mulMat:0.1,critAdd:5,desc:"La magia brucia di più e a volte esplode: +10% magia, +5% critico",sub:"vincolo_del_fuoco",subName:"Vincolo del Fuoco"},
 {id:"vincolato_dai_desideri_vincolo_dell_aria_p",job:"vincolato_dai_desideri",name:"Leggero come Vento",ap:240,gen:true,eva:8,desc:"I colpi trovano aria dove c'eri tu: +8% elusione",sub:"vincolo_dell_aria",subName:"Vincolo dell'Aria"},
 {id:"vincolato_dai_desideri_vincolo_della_terra_p",job:"vincolato_dai_desideri",name:"Ossa di Roccia",ap:240,gen:true,mulDef:0.1,mulRsd:0.05,desc:"La pietra nel sangue ti rende duro: +10% difesa, +5% resistenza magica",sub:"vincolo_della_terra",subName:"Vincolo della Terra"},
 {id:"cultista_di_sangue_rito_del_legame_p",job:"cultista_di_sangue",name:"Occhio sul Legato",ap:240,gen:true,hit:6,critAdd:5,desc:"Chi è legato a te non ti sfugge: +6% precisione, +5% critico",sub:"rito_del_legame",subName:"Rito del Legame"},
 {id:"cultista_di_sangue_rito_della_comunione_p",job:"cultista_di_sangue",name:"Vena Comune",ap:240,gen:true,healAdd:0.1,mulDef:0.05,desc:"Il sangue condiviso ti protegge: +5% difesa, +10% cure",sub:"rito_della_comunione",subName:"Rito della Comunione"},
 {id:"cultista_di_sangue_rito_della_furia_p",job:"cultista_di_sangue",name:"Sete Rossa",ap:240,gen:true,mulAtk:0.1,critAdd:8,desc:"La furia del rito spinge ogni colpo: +10% attacco, +8% critico",sub:"rito_della_furia",subName:"Rito della Furia"},
 {id:"strega_sentiero_del_bosco_nero_p",job:"strega",name:"Linfa Amara",ap:240,gen:true,mulRsd:0.08,mulDef:0.05,desc:"Il bosco ti indurisce: +5% difesa, +8% resistenza magica",sub:"sentiero_del_bosco_nero",subName:"Sentiero del Bosco Nero"},
 {id:"strega_sentiero_del_calderone_p",job:"strega",name:"Mano d'Alchimista",ap:240,gen:true,healAdd:0.12,desc:"Pozioni dosate con mano d'alchimista: +12% cure",sub:"sentiero_del_calderone",subName:"Sentiero del Calderone"},
 {id:"strega_sentiero_della_soglia_p",job:"strega",name:"Vista del Confine",ap:240,gen:true,eva:6,hit:5,desc:"Vedi oltre il velo: +5% precisione, +6% elusione",sub:"sentiero_della_soglia",subName:"Sentiero della Soglia"},
 {id:"inquisitore_ordine_del_sigillo_p",job:"inquisitore",name:"Prova Certa",ap:240,gen:true,hit:8,mulRsd:0.06,desc:"Dove c'è prova, non sbagli: +6% resistenza magica, +8% precisione",sub:"ordine_del_sigillo",subName:"Ordine del Sigillo"},
 {id:"inquisitore_ordine_della_confessione_p",job:"inquisitore",name:"Voce Pacificatrice",ap:240,gen:true,healAdd:0.1,eva:4,desc:"Parole giuste che curano e disarmano: +10% cure, +4% elusione",sub:"ordine_della_confessione",subName:"Ordine della Confessione"},
 {id:"inquisitore_ordine_della_lama_p",job:"inquisitore",name:"Esecutore Esatto",ap:240,gen:true,mulAtk:0.08,hit:6,desc:"Ogni colpo arriva dove deve: +8% attacco, +6% precisione",sub:"ordine_della_lama",subName:"Ordine della Lama"}
);

// Mestieri avanzati homebrew (parte 2): Egida, Tessitore d'Inverno, Ibrido Arcano, Sciamano, Maledetto, Ipnotista (originali Mythrender)
Object.assign(TAC_JOBS,{
  egida:{name:"Egida",from:"Egida",adv:["guerriero","artificiere"],role:"Difensore/controllo",res:"pt",mov:4,jmp:2,spd:1,hp:1.3,atk:1.0,mat:0.6,def:1.3,rsd:1.1,weapons:["spada","mazza","martello"],armor:["media","pesante"]},
  tessitore_d_inverno:{name:"Tessitore d'Inverno",from:"Tessitore d'Inverno",adv:["mago","druido"],role:"Magia di gelo/controllo",res:"pm",mov:4,jmp:2,spd:1,hp:0.95,atk:0.6,mat:1.3,def:0.85,rsd:1.25,weapons:["bastone","pugnale"],armor:["stoffa","leggera"]},
  ibrido_arcano:{name:"Ibrido Arcano",from:"Ibrido Arcano",adv:["barbaro","stregone"],role:"Furia arcana in mischia",res:"pt",mov:5,jmp:3,spd:1,hp:1.2,atk:1.15,mat:1.0,def:1.0,rsd:1.05,weapons:["spada","ascia","lancia"],armor:["leggera","media"]},
  sciamano:{name:"Sciamano",from:"Sciamano",adv:["ranger","chierico"],role:"Cure e magia degli spiriti",res:"pm",mov:4,jmp:2,spd:1,hp:1.05,atk:0.8,mat:1.2,def:0.95,rsd:1.2,weapons:["bastone","mazza","lancia"],armor:["stoffa","leggera","media"]},
  maledetto:{name:"Maledetto",from:"Maledetto",adv:["warlock","ladro"],role:"Combattente maledetto",res:"pt",mov:5,jmp:3,spd:1,hp:1.15,atk:1.15,mat:0.8,def:1.0,rsd:1.1,weapons:["spada","pugnale","ascia"],armor:["leggera","media"]},
  ipnotista:{name:"Ipnotista",from:"Ipnotista",adv:["monaco","bardo"],role:"Controllo mentale",res:"pm",mov:4,jmp:2,spd:1,hp:0.95,atk:0.7,mat:1.25,def:0.85,rsd:1.3,weapons:["bastone","pugnale"],armor:["stoffa","leggera"]}
});
Object.assign(TAC_JOB_KIND_ADV,{egida:["melee",1,1],tessitore_d_inverno:["magic",1,4],ibrido_arcano:["melee",1,1],sciamano:["magic",1,4],maledetto:["melee",1,1],ipnotista:["magic",1,4]});
Object.assign(TAC_PROFILE_ADV,{egida:"difensivo",tessitore_d_inverno:"aggressivo",ibrido_arcano:"aggressivo",sciamano:"supporto",maledetto:"aggressivo",ipnotista:"aggressivo"});
Object.assign(TAC_CLASS_TO_JOB,{"Egida":"guerriero","Tessitore d'Inverno":"mago","Ibrido Arcano":"barbaro","Sciamano":"druido","Maledetto":"warlock","Ipnotista":"bardo"});

TAC_SKILLS.push(
 // EGIDA
 S("egida_colpo_scudo","egida","Scudata di Respinta",160,"fis",{pt:3},R("mischia",1,1,2),A("singolo"),1.0,{push:1},"Una scudata che respinge il nemico di una cella."),
 S("egida_muro_vivente","egida","Muro vivente",170,"supp",{pt:3},R("se",0,0,0),A("singolo"),0,{buff:{def:0.3,shield:0.2,dur:2}},"Ti pianti a terra: difesa alta e uno scudo di forza."),
 S("egida_stretta_ferro","egida","Stretta di ferro",190,"fis",{pt:4},R("mischia",1,1,2),A("singolo"),1.2,{status:{id:"debolezza",chance:40},hostile:true},"Colpo di bordo che toglie vigore al bersaglio."),
 S("egida_spinta_bastione","egida","Spinta di bastione",200,"fis",{pt:5},R("se",0,0,0),A("cono",1),1.0,{push:1,status:{id:"prono",chance:25},hostile:true},"Avanzi con lo scudo e spingi indietro di 1 cella i nemici davanti a te."),
 S("egida_ultimo_bastione","egida","Ultima Linea",250,"supp",{pt:8},R("se",0,0,0),A("cerchio",1),0,{taunt:2,buff:{def:0.4,shield:0.4,dur:2}},"Tutti i nemici vicini guardano solo te, e tu non cedi."),
 // TESSITORE D'INVERNO
 S("tessitore_d_inverno_gelo_sangue","tessitore_d_inverno","Gelo nel sangue",160,"mag",{pm:3},R("bersaglio",1,4,4),A("singolo"),1.2,{elem:"gelo",status:{id:"rallentato",chance:35}},"Un freddo improvviso rallenta il bersaglio."),
 S("tessitore_d_inverno_passo_ghiaccio","tessitore_d_inverno","Passo sul ghiaccio",170,"mag",{pm:4},R("bersaglio",2,4,4),A("singolo"),0.5,{elem:"gelo",teleport:true},"Scivoli su una lastra di ghiaccio e compari accanto al bersaglio."),
 S("tessitore_d_inverno_schegge","tessitore_d_inverno","Pioggia di schegge",190,"mag",{pm:5},R("bersaglio",1,4,4),A("cerchio",1),1.1,{elem:"gelo",status:{id:"congelamento",chance:20}},"Schegge di brina cadono su un piccolo gruppo."),
 S("tessitore_d_inverno_manto_brina","tessitore_d_inverno","Manto di brina",200,"supp",{pm:4},R("se",0,0,0),A("singolo"),0,{buff:{rsd:0.25,shield:0.2,dur:3}},"Un velo di brina ti protegge dalla magia."),
 S("tessitore_d_inverno_inverno_eterno","tessitore_d_inverno","Inverno eterno",250,"mag",{pm:10},R("bersaglio",2,5,4),A("cerchio",2),1.4,{elem:"gelo",status:{id:"rallentato",chance:60},hostile:true},"Una bufera immobile gela tutta l'area."),
 // IBRIDO ARCANO
 S("ibrido_arcano_sangue_selvaggio","ibrido_arcano","Ferita Arcana",160,"fis",{pt:3},R("mischia",1,1,2),A("singolo"),1.2,{elem:"fiamma",status:{id:"sanguinamento",chance:30}},"Colpo infuso di magia grezza che apre una ferita."),
 S("ibrido_arcano_furia_arcana","ibrido_arcano","Furia arcana",170,"supp",{pt:3},R("se",0,0,0),A("singolo"),0,{buff:{atk:0.25,dur:3}},"Il sangue si accende: i tuoi colpi sono più forti."),
 S("ibrido_arcano_doppio_colpo","ibrido_arcano","Doppio colpo",190,"fis",{pt:4},R("mischia",1,1,2),A("singolo"),0.65,{hits:2},"Due fendenti rapidi alimentati dalla furia."),
 S("ibrido_arcano_scarica_selvaggia","ibrido_arcano","Scarica selvaggia",200,"fis",{pt:5},R("se",0,0,0),A("cerchio",1),1.0,{elem:"fulmine",status:{id:"paralisi",chance:15},hostile:true},"Il potere sfugge al controllo e scarica intorno a te."),
 S("ibrido_arcano_furia_suprema","ibrido_arcano","Furia suprema",250,"fis",{pt:9},R("mischia",1,1,2),A("singolo"),2.0,{critAdd:20},"Un colpo solo, con tutta la furia che hai."),
 // SCIAMANO
 S("sciamano_dardo_spirito","sciamano","Dardo dello spirito",160,"mag",{pm:2},R("bersaglio",1,4,4),A("singolo"),1.2,{elem:"luce"},"Uno spirito lancia un dardo di luce pallida."),
 S("sciamano_totem_guida","sciamano","Totem guida",170,"supp",{pm:3},R("bersaglio",0,3,3),A("singolo"),0,{buff:{atk:0.2,def:0.15,dur:2}},"Un totem evocato guida e rafforza un alleato."),
 S("sciamano_danza_rituale","sciamano","Danza rituale",190,"supp",{pm:5},R("bersaglio",0,3,3),A("cerchio",1),0,{buff:{rsd:0.15,dur:2},status:{id:"rigenerazione",chance:100}},"Una danza lenta che rigenera gli alleati vicini al bersaglio."),
 S("sciamano_vento_spiriti","sciamano","Vento degli spiriti",200,"mag",{pm:5},R("linea",1,4,4),A("linea",3),1.3,{elem:"luce"},"Una raffica di spiriti attraversa la fila di nemici."),
 S("sciamano_concilio","sciamano","Concilio degli spiriti",250,"cura",{pm:9},R("bersaglio",0,3,3),A("cerchio",2),1.1,{cleanse:true},"Gli spiriti si radunano: curano e liberano gli alleati dagli effetti."),
 // MALEDETTO
 S("maledetto_marchio_maledizione","maledetto","Marchio della maledizione",160,"fis",{pt:2},R("mischia",1,1,2),A("singolo"),1.0,{elem:"ombra",status:{id:"marchio",chance:40}},"Il colpo lascia sulla pelle un segno scuro."),
 S("maledetto_sussurro_oscuro","maledetto","Sussurro oscuro",170,"fis",{pt:3},R("bersaglio",1,3,4),A("singolo"),0.9,{elem:"ombra",status:{id:"debolezza",chance:40},hostile:true},"Una voce nella testa del nemico gli toglie le forze."),
 S("maledetto_dominio_parziale","maledetto","Dominio parziale",190,"supp",{pt:4},R("se",0,0,0),A("singolo"),0,{buff:{atk:0.25,rsd:0.15,dur:2}},"Cedi un poco alla maledizione e ne guadagni forza."),
 S("maledetto_sfogo_controllato","maledetto","Sfogo controllato",200,"fis",{pt:5},R("se",0,0,0),A("cerchio",1),1.2,{elem:"ombra",status:{id:"paura",chance:25},hostile:true},"La maledizione esplode intorno a te, ma decidi tu dove."),
 S("maledetto_maledizione_domata","maledetto","Maledizione domata",250,"fis",{pt:8},R("mischia",1,1,2),A("singolo"),1.8,{elem:"ombra",mark:{dmgTaken:0.25,dur:2}},"Scarichi tutta la maledizione in un solo affondo: il bersaglio subisce il 25% di danni in più per 2 turni."),
 // IPNOTISTA
 S("ipnotista_sguardo_ipnotico","ipnotista","Sguardo Fisso",160,"mag",{pm:3},R("bersaglio",1,4,4),A("singolo"),0.7,{elem:"ombra",status:{id:"immobile",chance:35},hostile:true},"Lo sguardo inchioda il bersaglio sul posto."),
 S("ipnotista_suggestione_sottile","ipnotista","Suggestione sottile",170,"mag",{pm:3},R("bersaglio",1,4,4),A("singolo"),0.5,{status:{id:"debolezza",chance:50},hostile:true},"Una frase bisbigliata fa vacillare la volontà del nemico."),
 S("ipnotista_velo_mentale","ipnotista","Velo mentale",190,"supp",{pm:4},R("se",0,0,0),A("singolo"),0,{buff:{rsd:0.3,shield:0.15,dur:3}},"Un velo sulla mente ti protegge dalle intrusioni."),
 S("ipnotista_comando_nascosto","ipnotista","Comando nascosto",200,"mag",{pm:5},R("bersaglio",1,4,4),A("singolo"),1.2,{elem:"ombra",status:{id:"silenzio",chance:40},hostile:true},"Un ordine silenzioso zittisce chi lo riceve."),
 S("ipnotista_marionettista","ipnotista","Marionettista",250,"mag",{pm:9},R("bersaglio",1,4,4),A("singolo"),1.3,{elem:"ombra",status:{id:"paralisi",chance:40},mark:{dmgTaken:0.2,dur:2},hostile:true},"Muovi il bersaglio come un burattino: subisce il 20% di danni in più per 2 turni."),

 // === SOTTOCLASSI ===
 // Egida
 S("egida_ordine_del_baluardo_1","egida","Provocazione del baluardo",220,"supp",{pt:4},R("se",0,0,0),A("cerchio",2),0,{taunt:2,buff:{def:0.15,dur:2},sub:"ordine_del_baluardo",subName:"Ordine del Baluardo"},"Tutti i nemici vicini devono per forza guardare te."),
 S("egida_ordine_del_baluardo_2","egida","Zona di controllo",300,"fis",{pt:5},R("mischia",1,1,2),A("singolo"),1.1,{status:{id:"immobile",chance:50},hostile:true,sub:"ordine_del_baluardo",subName:"Ordine del Baluardo"},"Chi ti passa vicino resta bloccato dal tuo colpo."),
 S("egida_ordine_del_sacrificio_1","egida","Legame del sacrificio",220,"supp",{pt:4},R("bersaglio",1,3,3),A("singolo"),0,{buff:{def:0.3,dur:2},status:{id:"rigenerazione",chance:100},sub:"ordine_del_sacrificio",subName:"Ordine del Sacrificio"},"Ti leghi a un alleato: lo ripari e lo rigeneri."),
 S("egida_ordine_del_sacrificio_2","egida","Fardello condiviso",300,"cura",{pt:5},R("bersaglio",1,3,3),A("singolo"),1.0,{cleanse:true,sub:"ordine_del_sacrificio",subName:"Ordine del Sacrificio"},"Prendi su di te il male dell'alleato e lo curi."),
 S("egida_ordine_della_rappresagli_1","egida","Contraccolpo",220,"fis",{pt:3},R("mischia",1,1,2),A("singolo"),1.3,{critAdd:20,sub:"ordine_della_rappresagli",subName:"Ordine della Rappresaglia"},"Rispondi a un colpo con uno più duro."),
 S("egida_ordine_della_rappresagli_2","egida","Scudo tagliente",320,"fis",{pt:5},R("mischia",1,1,2),A("singolo"),1.3,{mark:{dmgTaken:0.2,dur:2},sub:"ordine_della_rappresagli",subName:"Ordine della Rappresaglia"},"Il bordo affilato dello scudo segna il bersaglio: subisce il 20% di danni in più per 2 turni."),
 // Tessitore d'Inverno
 S("tessitore_d_inverno_via_del_disgelo_1","tessitore_d_inverno","Onda di disgelo",220,"mag",{pm:5},R("bersaglio",2,5,4),A("cerchio",2),0.9,{elem:"gelo",status:{id:"prono",chance:50},hostile:true,sub:"via_del_disgelo",subName:"Via del Disgelo"},"Un'ondata d'acqua gelida travolge l'area."),
 S("tessitore_d_inverno_via_del_disgelo_2","tessitore_d_inverno","Vapore accecante",300,"mag",{pm:5},R("bersaglio",1,4,4),A("cerchio",1),0.9,{elem:"fiamma",status:{id:"cecita",chance:45},hostile:true,sub:"via_del_disgelo",subName:"Via del Disgelo"},"Gelo e fuoco si incontrano e un vapore bianco acceca."),
 S("tessitore_d_inverno_via_del_gelo_eterno_1","tessitore_d_inverno","Prigione di ghiaccio",240,"mag",{pm:6},R("bersaglio",1,4,4),A("singolo"),0.8,{elem:"gelo",status:{id:"immobile",chance:70},hostile:true,sub:"via_del_gelo_eterno",subName:"Via del Gelo Eterno"},"Il bersaglio resta chiuso in una gabbia di ghiaccio."),
 S("tessitore_d_inverno_via_del_gelo_eterno_2","tessitore_d_inverno","Gelo permanente",320,"mag",{pm:6},R("bersaglio",1,4,4),A("cerchio",1),1.1,{elem:"gelo",mark:{dmgTaken:0.2,dur:2},sub:"via_del_gelo_eterno",subName:"Via del Gelo Eterno"},"Il ghiaccio non si scioglie: i nemici subiscono il 20% di danni in più per 2 turni."),
 S("tessitore_d_inverno_via_della_bufera_1","tessitore_d_inverno","Venti taglienti",220,"mag",{pm:4},R("linea",1,4,4),A("linea",3),1.0,{elem:"gelo",sub:"via_della_bufera",subName:"Via della Bufera"},"Raffiche di neve e lame d'aria colpiscono in fila."),
 S("tessitore_d_inverno_via_della_bufera_2","tessitore_d_inverno","Passo della tormenta",300,"mag",{pm:5},R("bersaglio",2,4,4),A("singolo"),0.6,{elem:"gelo",teleport:true,buff:{rsd:0.2,dur:2},sub:"via_della_bufera",subName:"Via della Bufera"},"Ti sposti in un turbine di neve che ti copre."),
 // Ibrido Arcano
 S("ibrido_arcano_retaggio_del_drago_1","ibrido_arcano","Soffio minore",220,"fis",{pt:4},R("se",0,0,0),A("cono",2),1.0,{elem:"fiamma",status:{id:"bruciatura",chance:35},hostile:true,sub:"retaggio_del_drago",subName:"Retaggio del Drago"},"Un breve soffio di fuoco in cono."),
 S("ibrido_arcano_retaggio_del_drago_2","ibrido_arcano","Squame indurite",300,"supp",{pt:4},R("se",0,0,0),A("singolo"),0,{buff:{def:0.3,rsd:0.2,dur:3},sub:"retaggio_del_drago",subName:"Retaggio del Drago"},"La pelle si copre di squame durissime."),
 S("ibrido_arcano_retaggio_del_vuoto_1","ibrido_arcano","Tocco del vuoto",220,"fis",{pt:4},R("mischia",1,1,2),A("singolo"),1.2,{elem:"ombra",status:{id:"silenzio",chance:35},hostile:true,sub:"retaggio_del_vuoto",subName:"Retaggio del Vuoto"},"Un colpo che risucchia la voce e la mente."),
 S("ibrido_arcano_retaggio_del_vuoto_2","ibrido_arcano","Passo nel nulla",300,"fis",{pt:5},R("bersaglio",2,4,4),A("singolo"),0.8,{elem:"ombra",teleport:true,sub:"retaggio_del_vuoto",subName:"Retaggio del Vuoto"},"Sparisci nel vuoto e riappari addosso al nemico."),
 S("ibrido_arcano_retaggio_della_bestia_1","ibrido_arcano","Artigli selvaggi",220,"fis",{pt:5},R("mischia",1,1,2),A("singolo"),0.55,{hits:3,status:{id:"sanguinamento",chance:25},sub:"retaggio_della_bestia",subName:"Retaggio della Bestia"},"Tre artigliate in rapida successione."),
 S("ibrido_arcano_retaggio_della_bestia_2","ibrido_arcano","Balzo predatore",320,"fis",{pt:6},R("bersaglio",2,4,4),A("singolo"),1.4,{leapTo:true,backBonus:0.3,sub:"retaggio_della_bestia",subName:"Retaggio della Bestia"},"Ti lanci sulla preda e colpisci ai fianchi."),
 // Sciamano
 S("sciamano_sentiero_degli_antenati_1","sciamano","Benedizione degli antenati",220,"cura",{pm:4},R("bersaglio",0,3,4),A("singolo"),1.2,{status:{id:"benedizione",chance:60},sub:"sentiero_degli_antenati",subName:"Sentiero degli Antenati"},"Gli avi curano e benedicono l'alleato."),
 S("sciamano_sentiero_degli_antenati_2","sciamano","Cerchio degli Avi",300,"supp",{pm:6},R("bersaglio",0,3,3),A("cerchio",2),0,{buff:{def:0.2,shield:0.2,dur:2},sub:"sentiero_degli_antenati",subName:"Sentiero degli Antenati"},"Un cerchio di spiriti avvolge gli alleati."),
 S("sciamano_sentiero_della_tempesta_1","sciamano","Furia elementale",240,"mag",{pm:5},R("bersaglio",1,5,4),A("singolo"),1.5,{elem:"fulmine",status:{id:"paralisi",chance:20},sub:"sentiero_della_tempesta",subName:"Sentiero della Tempesta"},"Un lampo cade sul bersaglio."),
 S("sciamano_sentiero_della_tempesta_2","sciamano","Balzo di Tempesta",320,"mag",{pm:5},R("bersaglio",2,4,4),A("singolo"),0.7,{elem:"fulmine",teleport:true,conductive_bonus:0.25,sub:"sentiero_della_tempesta",subName:"Sentiero della Tempesta"},"Ti sposti con uno schianto di tuono."),
 S("sciamano_sentiero_delle_ombra_1","sciamano","Maschera degli spiriti",220,"supp",{pm:4},R("se",0,0,0),A("singolo"),0,{buff:{shield:0.3,def:0.15,dur:2},sub:"sentiero_delle_ombra",subName:"Sentiero degli Spettri"},"Ombre spettrali ti avvolgono e attutiscono i colpi."),
 S("sciamano_sentiero_delle_ombra_2","sciamano","Terrore sciamanico",300,"mag",{pm:5},R("bersaglio",1,4,4),A("cerchio",1),0.8,{elem:"ombra",status:{id:"paura",chance:50},hostile:true,sub:"sentiero_delle_ombra",subName:"Sentiero degli Spettri"},"Gli spiriti mostrano ai nemici cosa li aspetta."),
 // Maledetto
 S("maledetto_dominio_1","maledetto","Sguardo che piega",220,"fis",{pt:5},R("bersaglio",1,4,4),A("singolo"),0.5,{elem:"ombra",status:{id:"immobile",chance:45},hostile:true,sub:"dominio",subName:"Dominio"},"Un'occhiata ferma il nemico dov'è."),
 S("maledetto_dominio_2","maledetto","Comando assoluto",300,"fis",{pt:4},R("mischia",1,1,2),A("singolo"),1.0,{elem:"ombra",status:{id:"silenzio",chance:40},hostile:true,sub:"dominio",subName:"Dominio"},"Imponi la tua volontà con un tocco."),
 S("maledetto_rifiuto_1","maledetto","Colpo di rabbia",220,"fis",{pt:4},R("mischia",1,1,2),A("singolo"),1.5,{critAdd:15,sub:"rifiuto",subName:"Rifiuto"},"La maledizione che rifiuti si fa colpo."),
 S("maledetto_rifiuto_2","maledetto","Barriera di rifiuto",300,"supp",{pt:4},R("se",0,0,0),A("singolo"),0,{buff:{def:0.2,rsd:0.25,shield:0.15,dur:3},sub:"rifiuto",subName:"Rifiuto"},"Respingi il male con tutta la tua ostinazione."),
 S("maledetto_simbiosi_1","maledetto","Scambio vitale",220,"supp",{pt:3},R("se",0,0,0),A("singolo"),0,{buff:{atk:0.15,dur:2},status:{id:"rigenerazione",chance:100},sub:"simbiosi",subName:"Simbiosi"},"Cedi un po' di sangue alla maledizione e torni più forte."),
 S("maledetto_simbiosi_2","maledetto","Voce amica",300,"fis",{pt:5},R("bersaglio",1,3,4),A("singolo"),1.1,{elem:"ombra",status:{id:"veleno",chance:40},sub:"simbiosi",subName:"Simbiosi"},"La maledizione, ormai alleata, colpisce al tuo posto."),
 // Ipnotista
 S("ipnotista_scuola_del_terrore_1","ipnotista","Visione angosciante",220,"mag",{pm:5},R("bersaglio",1,4,4),A("singolo"),0.9,{elem:"ombra",status:{id:"paura",chance:60},hostile:true,sub:"scuola_del_terrore",subName:"Scuola del Terrore"},"Mostri al nemico il suo peggior incubo."),
 S("ipnotista_scuola_del_terrore_2","ipnotista","Panico contagioso",320,"mag",{pm:7},R("bersaglio",1,4,4),A("cerchio",2),0.7,{elem:"ombra",status:{id:"paura",chance:40},hostile:true,sub:"scuola_del_terrore",subName:"Scuola del Terrore"},"La paura salta da un nemico all'altro."),
 S("ipnotista_scuola_dell_illusione_1","ipnotista","Sosia Evanescente",220,"supp",{pm:4},R("se",0,0,0),A("singolo"),0,{buff:{shield:0.35,def:0.2,dur:2},sub:"scuola_dell_illusione",subName:"Scuola dei Miraggi"},"Un tuo doppio incassa il primo colpo."),
 S("ipnotista_scuola_dell_illusione_2","ipnotista","Realtà distorta",300,"mag",{pm:6},R("bersaglio",1,4,4),A("cerchio",1),1.0,{elem:"luce",status:{id:"cecita",chance:45},hostile:true,sub:"scuola_dell_illusione",subName:"Scuola dei Miraggi"},"Luci false confondono la vista dei nemici."),
 S("ipnotista_scuola_della_persuasione_1","ipnotista","Parola suadente",220,"supp",{pm:4},R("bersaglio",0,3,3),A("singolo"),0,{buff:{atk:0.2,def:0.15,dur:2},status:{id:"benedizione",chance:100},sub:"scuola_della_persuasione",subName:"Scuola della Persuasione"},"Parole giuste che danno coraggio a un alleato."),
 S("ipnotista_scuola_della_persuasione_2","ipnotista","Rete di influenza",300,"mag",{pm:5},R("bersaglio",1,4,4),A("singolo"),0.6,{status:{id:"debolezza",chance:40},mark:{dmgTaken:0.2,dur:3},hostile:true,sub:"scuola_della_persuasione",subName:"Scuola della Persuasione"},"Fili invisibili di fiducia indeboliscono il bersaglio: subisce il 20% di danni in più per 3 turni.")
);

TAC_REACTIONS.push(
 {id:"egida_r_riflesso",job:"egida",name:"Riflesso corazzato",ap:190,chance:30,pow:0.8,desc:"Chi ti colpisce in mischia riceve una scudata."},
 {id:"tessitore_d_inverno_r_brina",job:"tessitore_d_inverno",name:"Brina riflessa",ap:190,chance:30,magReduce:0.4,desc:"Un velo di brina assorbe parte della magia."},
 {id:"ibrido_arcano_r_sangue",job:"ibrido_arcano",name:"Sangue in rivolta",ap:190,chance:30,pow:0.8,desc:"Rispondi al colpo con un morso di magia grezza."},
 {id:"sciamano_r_spirito",job:"sciamano",name:"Spirito Soccorritore",ap:190,chance:25,heal:0.1,desc:"Uno spirito richiude parte delle ferite."},
 {id:"maledetto_r_ritorsione",job:"maledetto",name:"Ritorsione oscura",ap:190,chance:30,pow:0.8,desc:"La maledizione colpisce chi ti ha ferito."},
 {id:"ipnotista_r_miraggio",job:"ipnotista",name:"Miraggio",ap:190,chance:25,dodge:true,desc:"Il nemico colpisce un'immagine, non te."}
);

TAC_PASSIVES.push(
 {id:"egida_p_muro",job:"egida",name:"Postura dell'egida",ap:190,gen:true,mulDef:0.1,mulRsd:0.05,desc:"Sempre dietro lo scudo: +10% difesa, +5% resistenza magica"},
 {id:"tessitore_d_inverno_p_cuore",job:"tessitore_d_inverno",name:"Cuore di ghiaccio",ap:190,gen:true,mulMat:0.1,mulRsd:0.05,desc:"Mente fredda, potere freddo: +5% resistenza magica, +10% magia"},
 {id:"ibrido_arcano_p_sangue",job:"ibrido_arcano",name:"Corpo potenziato",ap:190,gen:true,mulAtk:0.08,mulMat:0.06,desc:"Il sangue arcano rinforza il corpo: +8% attacco, +6% magia"},
 {id:"sciamano_p_patto",job:"sciamano",name:"Patto degli spiriti",ap:190,gen:true,healAdd:0.08,mulMat:0.06,desc:"Gli spiriti potenziano magie e cure: +6% magia, +8% cure"},
 {id:"maledetto_p_segno",job:"maledetto",name:"Corpo segnato",ap:190,gen:true,mulAtk:0.08,mulRsd:0.06,desc:"La maledizione ti indurisce: +8% attacco, +6% resistenza magica"},
 {id:"ipnotista_p_velo",job:"ipnotista",name:"Mente impenetrabile",ap:190,gen:true,mulMat:0.08,mulRsd:0.08,desc:"Nessuno legge la tua mente: +8% resistenza magica, +8% magia"},
 // sottoclassi
 {id:"egida_ordine_del_baluardo_p",job:"egida",name:"Zona presidiata",ap:240,gen:true,mulDef:0.1,hit:4,sub:"ordine_del_baluardo",subName:"Ordine del Baluardo",desc:"Presidi il campo con lo scudo: +10% difesa, +4% precisione"},
 {id:"egida_ordine_del_sacrificio_p",job:"egida",name:"Presenza protettiva",ap:240,gen:true,healAdd:0.1,mulDef:0.05,sub:"ordine_del_sacrificio",subName:"Ordine del Sacrificio",desc:"Proteggi chi ti sta accanto: +5% difesa, +10% cure"},
 {id:"egida_ordine_della_rappresagli_p",job:"egida",name:"Rappresaglia fulminea",ap:240,gen:true,mulAtk:0.08,critAdd:8,sub:"ordine_della_rappresagli",subName:"Ordine della Rappresaglia",desc:"Ogni offesa torna indietro più dura: +8% attacco, +8% critico"},
 {id:"tessitore_d_inverno_via_del_disgelo_p",job:"tessitore_d_inverno",name:"Equilibrio termico",ap:240,gen:true,mulMat:0.08,hit:5,sub:"via_del_disgelo",subName:"Via del Disgelo",desc:"Caldo e freddo in equilibrio: +8% magia, +5% precisione"},
 {id:"tessitore_d_inverno_via_del_gelo_eterno_p",job:"tessitore_d_inverno",name:"Congelamento",ap:240,gen:true,mulMat:0.06,critAdd:8,sub:"via_del_gelo_eterno",subName:"Via del Gelo Eterno",desc:"Il gelo trova il punto debole: +6% magia, +8% critico"},
 {id:"tessitore_d_inverno_via_della_bufera_p",job:"tessitore_d_inverno",name:"Occhio della tempesta",ap:240,gen:true,eva:6,mulRsd:0.08,sub:"via_della_bufera",subName:"Via della Bufera",desc:"Calmo nel mezzo della bufera: +8% resistenza magica, +6% elusione"},
 {id:"ibrido_arcano_retaggio_del_drago_p",job:"ibrido_arcano",name:"Sangue di drago",ap:240,gen:true,mulRsd:0.1,mulDef:0.05,sub:"retaggio_del_drago",subName:"Retaggio del Drago",desc:"Il sangue di drago ti protegge: +5% difesa, +10% resistenza magica"},
 {id:"ibrido_arcano_retaggio_del_vuoto_p",job:"ibrido_arcano",name:"Sussurro del vuoto",ap:240,gen:true,eva:6,mulRsd:0.06,sub:"retaggio_del_vuoto",subName:"Retaggio del Vuoto",desc:"Il vuoto ti sussurra dove andare: +6% resistenza magica, +6% elusione"},
 {id:"ibrido_arcano_retaggio_della_bestia_p",job:"ibrido_arcano",name:"Istinti ferini",ap:240,gen:true,mulAtk:0.08,critAdd:6,sub:"retaggio_della_bestia",subName:"Retaggio della Bestia",desc:"Istinto da predatore: +8% attacco, +6% critico"},
 {id:"sciamano_sentiero_degli_antenati_p",job:"sciamano",name:"Saggezza tramandata",ap:240,gen:true,healAdd:0.1,mulRsd:0.05,sub:"sentiero_degli_antenati",subName:"Sentiero degli Antenati",desc:"Gli avi ti guidano: +5% resistenza magica, +10% cure"},
 {id:"sciamano_sentiero_della_tempesta_p",job:"sciamano",name:"Furia del cielo",ap:240,gen:true,mulMat:0.1,critAdd:6,sub:"sentiero_della_tempesta",subName:"Sentiero della Tempesta",desc:"Il cielo carica le tue magie: +10% magia, +6% critico"},
 {id:"sciamano_sentiero_delle_ombra_p",job:"sciamano",name:"Passo silenzioso",ap:240,gen:true,eva:8,hit:3,sub:"sentiero_delle_ombra",subName:"Sentiero degli Spettri",desc:"Ti muovi senza far rumore: +3% precisione, +8% elusione"},
 {id:"maledetto_dominio_p",job:"maledetto",name:"Mente Temprata",ap:240,gen:true,mulRsd:0.1,hit:4,sub:"dominio",subName:"Dominio",desc:"La volontà tiene a bada la magia nemica: +10% resistenza magica, +4% precisione"},
 {id:"maledetto_rifiuto_p",job:"maledetto",name:"Lotta costante",ap:240,gen:true,mulDef:0.1,below:0.5,sub:"rifiuto",subName:"Rifiuto",desc:"Non cedi neanche ferito: +10% difesa sotto metà PF"},
 {id:"maledetto_simbiosi_p",job:"maledetto",name:"Equilibrio interiore",ap:240,gen:true,healAdd:0.08,mulAtk:0.06,sub:"simbiosi",subName:"Simbiosi",desc:"Tu e la maledizione vi curate a vicenda: +6% attacco, +8% cure"},
 {id:"ipnotista_scuola_del_terrore_p",job:"ipnotista",name:"Presenza inquietante",ap:240,gen:true,mulMat:0.08,hit:4,sub:"scuola_del_terrore",subName:"Scuola del Terrore",desc:"Il tuo sguardo mette a disagio: +8% magia, +4% precisione"},
 {id:"ipnotista_scuola_dell_illusione_p",job:"ipnotista",name:"Scena elaborata",ap:240,gen:true,eva:8,mulMat:0.05,sub:"scuola_dell_illusione",subName:"Scuola dei Miraggi",desc:"Ogni illusione è una scena curata: +5% magia, +8% elusione"},
 {id:"ipnotista_scuola_della_persuasione_p",job:"ipnotista",name:"Voce Persuasiva",ap:240,gen:true,healAdd:0.08,mulRsd:0.08,sub:"scuola_della_persuasione",subName:"Scuola della Persuasione",desc:"Parole che calmano e convincono: +8% resistenza magica, +8% cure"}
);

// Mestieri avanzati homebrew, gruppo 3 (originali Mythrender)
Object.assign(TAC_JOBS,{
  pugile:{name:"Pugile",from:"Pugile",adv:["barbaro","monaco"],role:"Combattente a mani nude",res:"pt",mov:5,jmp:2,spd:2,hp:1.2,atk:1.15,mat:0.6,def:1.1,rsd:0.9,weapons:["mazza","ascia"],armor:["leggera","media"]},
  vagabondo:{name:"Vagabondo",from:"Vagabondo",adv:["ladro","bardo"],role:"Schermidore furtivo e ingannatore",res:"pt",mov:6,jmp:3,spd:2,hp:0.95,atk:1.1,mat:0.8,def:0.9,rsd:1.0,weapons:["pugnale","spada"],armor:["leggera"]},
  portatore_della_lama_viv:{name:"Portatore della Lama Viva",from:"Portatore della Lama Viva",adv:["guerriero","warlock"],role:"Duellante con arma simbionte",res:"pt",mov:4,jmp:2,spd:1,hp:1.15,atk:1.2,mat:0.9,def:1.1,rsd:1.0,weapons:["spada","ascia"],armor:["media","pesante"]},
  lama_runica:{name:"Lama Runica",from:"Lama Runica",adv:["guerriero","artificiere"],role:"Guerriero inciso di rune",res:"pm",mov:5,jmp:2,spd:1,hp:1.1,atk:1.1,mat:1.1,def:1.1,rsd:1.1,weapons:["spada","martello"],armor:["media","pesante"]},
  spadamante_del_prisma:{name:"Spadamante del Prisma",from:"Spadamante del Prisma",adv:["stregone","guerriero"],role:"Spadaccino di luce rifratta",res:"pm",mov:5,jmp:3,spd:2,hp:1.0,atk:1.1,mat:1.2,def:0.95,rsd:1.1,weapons:["spada"],armor:["leggera","media"]},
  cacciatore_di_taglie:{name:"Cacciatore di Taglie",from:"Cacciatore di Taglie",adv:["ranger","ladro"],role:"Inseguitore di prede marchiate",res:"pt",mov:5,jmp:3,spd:2,hp:1.05,atk:1.15,mat:0.7,def:1.0,rsd:0.9,weapons:["arco","lancia","pugnale"],armor:["leggera","media"]}
});
Object.assign(TAC_JOB_KIND_ADV,{pugile:["melee",1,1],vagabondo:["melee",1,1],portatore_della_lama_viv:["melee",1,1],lama_runica:["melee",1,1],spadamante_del_prisma:["melee",1,1],cacciatore_di_taglie:["ranged",2,5]});
Object.assign(TAC_PROFILE_ADV,{pugile:"aggressivo",vagabondo:"cacciatore",portatore_della_lama_viv:"aggressivo",lama_runica:"difensivo",spadamante_del_prisma:"aggressivo",cacciatore_di_taglie:"cacciatore"});
Object.assign(TAC_CLASS_TO_JOB,{"Pugile":"barbaro","Vagabondo":"ladro","Portatore della Lama Viva":"guerriero","Lama Runica":"guerriero","Spadamante del Prisma":"mago","Cacciatore di Taglie":"ranger"});

TAC_SKILLS.push(
 // ===== Pugile =====
 S("pugile_gancio_ferro","pugile","Gancio di ferro",160,"fis",{pt:2},R("mischia",1,1,2),A("singolo"),1.5,{},"Un gancio pieno che scuote le ossa al bersaglio."),
 S("pugile_combo_strada","pugile","Combinazione di strada",170,"fis",{pt:3},R("mischia",1,1,2),A("singolo"),0.6,{hits:3},"Tre colpi rapidi al corpo e al volto."),
 S("pugile_montante","pugile","Montante",190,"fis",{pt:4},R("mischia",1,1,3),A("singolo"),1.4,{push:1,status:{id:"prono",chance:30}},"Un montante che solleva e spinge indietro di 1 cella."),
 S("pugile_fiato_adrenalina","pugile","Fiato d'adrenalina",200,"supp",{pt:3},R("se",0,0,0),A("singolo"),0,{buff:{atk:0.25,def:0.15,dur:2}},"Respiri a fondo: più forza e più nervi saldi."),
 S("pugile_colpo_devastante","pugile","Colpo devastante",250,"fis",{pt:7},R("mischia",1,1,2),A("singolo"),2.3,{critAdd:20,status:{id:"fragilita",chance:50}},"Il pugno della vita: spacca guardia e armatura."),
 // ===== Vagabondo =====
 S("vagabondo_colpo_vigliacco","vagabondo","Colpo vigliacco",160,"fis",{pt:2},R("mischia",1,1,2),A("singolo"),1.2,{backBonus:0.4},"Colpisci quando l'altro guarda altrove."),
 S("vagabondo_sabbia_occhi","vagabondo","Sabbia negli occhi",170,"supp",{pt:2},R("bersaglio",1,2,2),A("singolo"),0.3,{status:{id:"cecita",chance:60},hostile:true},"Un pugno di polvere in faccia e via."),
 S("vagabondo_passo_leggero","vagabondo","Passo da gatto di strada",190,"supp",{pt:3},R("se",0,0,0),A("singolo"),0,{buff:{def:0.2,dur:2},retreat:2},"Scatti all'indietro, più difficile da prendere."),
 S("vagabondo_colpo_doppio","vagabondo","Colpo doppio",200,"fis",{pt:4},R("mischia",1,1,2),A("singolo"),0.85,{hits:2},"Due fendenti ravvicinati, uno sul fianco."),
 S("vagabondo_mille_volti","vagabondo","Mille volti",250,"supp",{pt:5},R("bersaglio",1,3,3),A("singolo"),0.5,{status:{id:"paura",chance:55},hostile:true,taunt:1},"Cambi faccia e voce: il nemico perde il filo."),
 // ===== Portatore della Lama Viva =====
 S("portatore_della_lama_viv_simbiosi","portatore_della_lama_viv","Fendente simbiotico",160,"fis",{pt:2},R("mischia",1,1,2),A("singolo"),1.45,{elem:"ombra"},"La lama vibra e morde più a fondo."),
 S("portatore_della_lama_viv_fame","portatore_della_lama_viv","Fame della lama",170,"fis",{pt:3},R("mischia",1,1,2),A("singolo"),1.5,{status:{id:"sanguinamento",chance:45}},"La lama chiede sangue e lo ottiene."),
 S("portatore_della_lama_viv_forma","portatore_della_lama_viv","Forma adattiva",190,"supp",{pt:3},R("se",0,0,0),A("singolo"),0,{buff:{atk:0.2,rsd:0.2,dur:2}},"L'arma cambia forma e ti veste di scaglie."),
 S("portatore_della_lama_viv_sussurro","portatore_della_lama_viv","Sussurro della lama",200,"fis",{pt:4},R("mischia",1,1,2),A("croce",1),1.0,{elem:"ombra",status:{id:"paura",chance:30}},"Un sibilo dalla lama gela chi ti sta intorno."),
 S("portatore_della_lama_viv_fusione","portatore_della_lama_viv","Fusione parziale",250,"fis",{pt:7},R("mischia",1,1,2),A("singolo"),2.2,{elem:"ombra",critAdd:15},"Il braccio si fonde con l'acciaio e il colpo cala."),
 // ===== Lama Runica =====
 S("lama_runica_incisione","lama_runica","Incisione veloce",160,"fis",{pm:2},R("mischia",1,1,2),A("singolo"),1.45,{elem:"fisico"},"Incidi una runa sul colpo e la fai esplodere."),
 S("lama_runica_runa_movimento","lama_runica","Runa di movimento",170,"supp",{pm:2},R("se",0,0,0),A("singolo"),0,{buff:{atk:0.15,dur:2},retreat:2},"Una runa ai piedi: scatti e guadagni slancio."),
 S("lama_runica_runa_pressione","lama_runica","Runa di pressione",190,"fis",{pm:4},R("mischia",1,1,2),A("singolo"),1.6,{push:1},"La runa preme sul bersaglio e lo spinge indietro di 1 cella."),
 S("lama_runica_runa_combinata","lama_runica","Runa combinata",200,"mag",{pm:5},R("bersaglio",1,3,4),A("cerchio",1),1.2,{elem:"fulmine",status:{id:"rallentato",chance:35}},"Due rune intrecciate scoppiano in un lampo."),
 S("lama_runica_ultima_runa","lama_runica","Ultima runa",250,"fis",{pm:8},R("mischia",1,1,2),A("singolo"),2.4,{elem:"luce",critAdd:15},"Tutte le rune del corpo si accendono nel colpo."),
 // ===== Spadamante del Prisma =====
 S("spadamante_del_prisma_lama","spadamante_del_prisma","Lama prismatica",160,"fis",{pm:2},R("mischia",1,1,2),A("singolo"),1.5,{elem:"luce"},"La lama spezza la luce in schegge colorate."),
 S("spadamante_del_prisma_slancio","spadamante_del_prisma","Slancio di combattimento",170,"supp",{pm:2},R("se",0,0,0),A("singolo"),0,{buff:{atk:0.2,dur:2}},"Accumuli ritmo: i tuoi colpi pesano di più per 2 turni."),
 S("spadamante_del_prisma_rifrazione","spadamante_del_prisma","Rifrazione",190,"mag",{pm:4},R("bersaglio",1,3,4),A("linea",3),1.3,{elem:"luce"},"Un raggio rifratto trapassa la fila di nemici."),
 S("spadamante_del_prisma_risolutivo","spadamante_del_prisma","Colpo risolutivo",200,"fis",{pm:5},R("mischia",1,1,2),A("singolo"),1.9,{elem:"luce",critAdd:15},"Scarichi tutto lo slancio in un solo taglio."),
 S("spadamante_del_prisma_luce_accecante","spadamante_del_prisma","Luce accecante",250,"mag",{pm:6},R("bersaglio",1,3,3),A("cerchio",1),1.0,{elem:"luce",status:{id:"cecita",chance:55},hostile:true},"Il prisma lampeggia: chi guarda non vede più."),
 // ===== Cacciatore di Taglie =====
 S("cacciatore_di_taglie_marchio","cacciatore_di_taglie","Taglia Segnata",160,"supp",{pt:2},R("bersaglio",1,5,5),A("singolo"),0.4,{status:{id:"marchio",chance:100},mark:{dmgTaken:0.15,dur:3},hostile:true},"Segni la taglia: da ora subisce il 15% di danni in più per 3 turni."),
 S("cacciatore_di_taglie_studio","cacciatore_di_taglie","Studio del bersaglio",170,"dist",{pt:3},R("arco",2,5,5),A("singolo"),1.5,{critAdd:15,req:"arco"},"Hai letto i suoi movimenti: il tiro è preciso."),
 S("cacciatore_di_taglie_colpo_mirato","cacciatore_di_taglie","Colpo mirato",190,"dist",{pt:4},R("arco",2,5,5),A("singolo"),1.7,{never_miss:true,req:"arco"},"Tiro lento e ragionato: non manca mai."),
 S("cacciatore_di_taglie_fiuto","cacciatore_di_taglie","Fiuto da Segugio",200,"fis",{pt:4},R("bersaglio",1,4,4),A("singolo"),1.2,{noLos:true,leapTo:true},"Segui la traccia e piombi sulla preda."),
 S("cacciatore_di_taglie_colpo_finale","cacciatore_di_taglie","Colpo finale",250,"dist",{pt:7},R("arco",2,5,5),A("singolo"),2.3,{critAdd:25,req:"arco"},"L'ultima freccia: la caccia finisce qui.")
);
TAC_REACTIONS.push(
 {id:"pugile_r_incassa",job:"pugile",name:"Incassa e restituisci",ap:180,chance:30,pow:0.9,desc:"Assorbi il colpo e rispondi con un diretto."},
 {id:"vagabondo_r_fuga",job:"vagabondo",name:"Scarto da strada",ap:190,chance:30,dodge:true,desc:"Un passo di lato e il colpo ti sfiora appena."},
 {id:"portatore_della_lama_viv_r_scatto",job:"portatore_della_lama_viv",name:"Scatto della lama",ap:200,chance:30,pow:0.9,desc:"La lama scatta da sola contro chi ti attacca."},
 {id:"lama_runica_r_scudo",job:"lama_runica",name:"Scudo runico",ap:200,chance:30,magReduce:0.4,desc:"Una runa si accende e smorza la magia in arrivo."},
 {id:"spadamante_del_prisma_r_specchio",job:"spadamante_del_prisma",name:"Specchio di luce",ap:190,chance:25,dodge:true,desc:"Lasci un'immagine di luce e ti sposti."},
 {id:"cacciatore_di_taglie_r_contro",job:"cacciatore_di_taglie",name:"Tiro di rimando",ap:190,chance:30,pow:0.9,range:true,desc:"Rispondi con un tiro a chi ti ha puntato."}
);
TAC_PASSIVES.push(
 {id:"pugile_p_strada",job:"pugile",name:"Difesa da strada",ap:180,gen:true,mulDef:0.1,mulAtk:0.05,desc:"La strada ti ha temprato: +5% attacco, +10% difesa"},
 {id:"vagabondo_p_vita",job:"vagabondo",name:"Vita sulla strada",ap:180,gen:true,eva:6,critAdd:6,desc:"La strada ti ha reso sfuggente: +6% elusione, +6% critico"},
 {id:"portatore_della_lama_viv_p_legame",job:"portatore_della_lama_viv",name:"Legame con la lama",ap:200,gen:true,mulAtk:0.08,hit:5,desc:"La lama guida il tuo polso: +8% attacco, +5% precisione"},
 {id:"lama_runica_p_incisione",job:"lama_runica",name:"Corpo inciso",ap:200,gen:true,mulRsd:0.1,mulDef:0.05,desc:"Le rune sulla pelle ti proteggono: +5% difesa, +10% resistenza magica"},
 {id:"spadamante_del_prisma_p_luce",job:"spadamante_del_prisma",name:"Corpo di luce",ap:200,gen:true,mulMat:0.08,critAdd:6,desc:"La luce ti attraversa: +8% magia, +6% critico"},
 {id:"cacciatore_di_taglie_p_implacabile",job:"cacciatore_di_taglie",name:"Cacciatore implacabile",ap:190,gen:true,hit:8,mulAtk:0.05,desc:"Non perdi mai la traccia: +5% attacco, +8% precisione"}
);

// ===== Sottoclassi =====
TAC_SKILLS.push(
 // Pugile / Scuola del Ferro
 S("pugile_scuola_del_ferro_1","pugile","Corpo d'acciaio",250,"supp",{pt:3},R("se",0,0,0),A("singolo"),0,{buff:{def:0.3,shield:0.2,dur:3},sub:"scuola_del_ferro",subName:"Scuola del Ferro"},"Irrigidisci i muscoli: i colpi rimbalzano."),
 S("pugile_scuola_del_ferro_2","pugile","Presa ferrea",300,"fis",{pt:5},R("mischia",1,1,2),A("singolo"),1.4,{status:{id:"immobile",chance:60},sub:"scuola_del_ferro",subName:"Scuola del Ferro"},"Colpisci e afferri: il nemico non si muove."),
 // Pugile / Scuola dell'Anguilla
 S("pugile_scuola_dell_anguilla_1","pugile","Scivolare via",250,"fis",{pt:4},R("mischia",1,1,2),A("singolo"),1.2,{retreat:3,sub:"scuola_dell_anguilla",subName:"Scuola dell'Anguilla"},"Colpisci e ti sfili subito dalla portata."),
 S("pugile_scuola_dell_anguilla_2","pugile","Contorsione",300,"fis",{pt:5},R("bersaglio",1,3,3),A("singolo"),1.5,{leapTo:true,ignoreFacing:true,sub:"scuola_dell_anguilla",subName:"Scuola dell'Anguilla"},"Ti pieghi nello spazio stretto e arrivi sul fianco."),
 // Pugile / Scuola della Furia
 S("pugile_scuola_della_furia_1","pugile","Raffica selvaggia",250,"fis",{pt:6},R("mischia",1,1,2),A("singolo"),0.6,{hits:4,sub:"scuola_della_furia",subName:"Scuola della Furia"},"Quattro colpi senza guardia, uno dietro l'altro."),
 S("pugile_scuola_della_furia_2","pugile","Fiuto per il sangue",300,"fis",{pt:5},R("mischia",1,1,2),A("singolo"),1.6,{status:{id:"sanguinamento",chance:60},critAdd:20,sub:"scuola_della_furia",subName:"Scuola della Furia"},"Senti chi è ferito e ti avventi."),
 // Vagabondo / Sentiero dell'Ombra
 S("vagabondo_sentiero_dell_ombra_1","vagabondo","Colpo dal buio",250,"fis",{pt:4},R("mischia",1,1,2),A("singolo"),1.4,{backBonus:0.6,critAdd:15,sub:"sentiero_dell_ombra",subName:"Sentiero dell'Ombra"},"Esci dall'ombra e colpisci alle spalle."),
 S("vagabondo_sentiero_dell_ombra_2","vagabondo","Svanire",300,"supp",{pt:4},R("se",0,0,0),A("singolo"),0,{buff:{def:0.25,dur:2},teleport:true,sub:"sentiero_dell_ombra",subName:"Sentiero dell'Ombra"},"Ti confondi con l'oscurità e riappari altrove."),
 // Vagabondo / Sentiero della Lama
 S("vagabondo_sentiero_della_lama_1","vagabondo","Danza delle lame",250,"fis",{pt:5},R("mischia",1,1,2),A("singolo"),0.7,{hits:3,sub:"sentiero_della_lama",subName:"Sentiero della Lama"},"Tre tagli intrecciati, a ritmo di danza."),
 S("vagabondo_sentiero_della_lama_2","vagabondo","Turbine di lame",300,"fis",{pt:6},R("mischia",1,1,2),A("croce",1),1.2,{sub:"sentiero_della_lama",subName:"Sentiero della Lama"},"Giri su te stesso e tagli chi ti circonda."),
 // Vagabondo / Sentiero della Parola
 S("vagabondo_sentiero_della_parola_1","vagabondo","Lingua sciolta",250,"supp",{pt:3},R("bersaglio",1,3,3),A("singolo"),0.3,{status:{id:"silenzio",chance:50},taunt:2,hostile:true,sub:"sentiero_della_parola",subName:"Sentiero della Parola"},"Parli tanto e bene che l'altro si dimentica di agire."),
 S("vagabondo_sentiero_della_parola_2","vagabondo","Persuasione impossibile",300,"supp",{pt:5},R("bersaglio",1,4,4),A("singolo"),0.4,{mark:{dmgTaken:0.2,dur:2},status:{id:"debolezza",chance:55},hostile:true,sub:"sentiero_della_parola",subName:"Sentiero della Parola"},"Il nemico esita e subisce il 20% di danni in più per 2 turni."),
 // Portatore della Lama Viva / Evoluzione Adattiva
 S("portatore_della_lama_viv_evoluzione_adattiva_1","portatore_della_lama_viv","Forme multiple",250,"supp",{pt:4},R("se",0,0,0),A("singolo"),0,{buff:{atk:0.2,def:0.2,rsd:0.2,dur:2},sub:"evoluzione_adattiva",subName:"Evoluzione Adattiva"},"La lama prende la forma che serve al momento."),
 S("portatore_della_lama_viv_evoluzione_adattiva_2","portatore_della_lama_viv","Lama che impara",300,"fis",{pt:5},R("mischia",1,1,2),A("singolo"),1.5,{status:{id:"fragilita",chance:50},sub:"evoluzione_adattiva",subName:"Evoluzione Adattiva"},"La lama studia la difesa nemica e la incrina."),
 // Portatore della Lama Viva / Evoluzione Predatoria
 S("portatore_della_lama_viv_evoluzione_predatoria_1","portatore_della_lama_viv","Fame crescente",250,"fis",{pt:4},R("mischia",1,1,2),A("singolo"),1.7,{elem:"ombra",backBonus:0.3,sub:"evoluzione_predatoria",subName:"Evoluzione Predatoria"},"Un colpo carico della fame della lama."),
 S("portatore_della_lama_viv_evoluzione_predatoria_2","portatore_della_lama_viv","Morso vorace",300,"fis",{pt:6},R("mischia",1,1,2),A("singolo"),1.8,{elem:"ombra",status:{id:"sanguinamento",chance:55},sub:"evoluzione_predatoria",subName:"Evoluzione Predatoria"},"Il morso della lama apre una ferita che sanguina."),
 // Portatore della Lama Viva / Evoluzione Protettiva
 S("portatore_della_lama_viv_evoluzione_protettiva_1","portatore_della_lama_viv","Scudo vivente",250,"supp",{pt:4},R("bersaglio",0,2,3),A("cerchio",1),0,{buff:{def:0.25,shield:0.15,dur:2},sub:"evoluzione_protettiva",subName:"Evoluzione Protettiva"},"La lama si allarga a scudo sugli alleati vicini."),
 S("portatore_della_lama_viv_evoluzione_protettiva_2","portatore_della_lama_viv","Baluardo fedele",300,"supp",{pt:5},R("se",0,0,0),A("singolo"),0,{taunt:2,buff:{def:0.3,rsd:0.2,dur:3},sub:"evoluzione_protettiva",subName:"Evoluzione Protettiva"},"Ti pianti avanti: i nemici colpiscono te."),
 // Lama Runica / Scuola del Passo
 S("lama_runica_scuola_del_passo_1","lama_runica","Passo runico",250,"supp",{pm:4},R("bersaglio",1,4,4),A("singolo"),0.9,{teleport:true,sub:"scuola_del_passo",subName:"Scuola del Passo"},"Una runa d'arrivo e ti trovi già lì."),
 S("lama_runica_scuola_del_passo_2","lama_runica","Rune di inciampo",300,"mag",{pm:4},R("bersaglio",1,3,4),A("cerchio",1),0.9,{status:{id:"prono",chance:55},hostile:true,sub:"scuola_del_passo",subName:"Scuola del Passo"},"Rune sul terreno: chi corre, cade."),
 // Lama Runica / Scuola della Barriera
 S("lama_runica_scuola_della_barriera_1","lama_runica","Runa di barriera",250,"supp",{pm:4},R("se",0,0,0),A("singolo"),0,{buff:{shield:0.35,def:0.1,dur:3},sub:"scuola_della_barriera",subName:"Scuola della Barriera"},"Una barriera di rune ti avvolge."),
 S("lama_runica_scuola_della_barriera_2","lama_runica","Riflesso inciso",300,"fis",{pm:5},R("mischia",1,1,2),A("singolo"),1.4,{push:1,elem:"fulmine",buff:{def:0.15,dur:2},sub:"scuola_della_barriera",subName:"Scuola della Barriera"},"Rimandi il colpo con una scarica che spinge il nemico indietro di 1 cella."),
 // Lama Runica / Scuola della Furia
 S("lama_runica_scuola_della_furia_1","lama_runica","Rune aggressive",250,"fis",{pm:5},R("mischia",1,1,2),A("singolo"),1.9,{elem:"fiamma",sub:"scuola_della_furia",subName:"Scuola delle Rune Ardenti"},"Le rune arrossano e il colpo brucia."),
 S("lama_runica_scuola_della_furia_2","lama_runica","Furia incisa",300,"fis",{pm:6},R("mischia",1,1,2),A("croce",1),1.3,{elem:"fiamma",status:{id:"bruciatura",chance:50},sub:"scuola_della_furia",subName:"Scuola delle Rune Ardenti"},"Le rune esplodono in un anello di fuoco."),
 // Spadamante / Prisma Puro
 S("spadamante_del_prisma_cammino_del_prisma_puro_1","spadamante_del_prisma","Fuoco concentrato",250,"fis",{pm:5},R("mischia",1,1,2),A("singolo"),2.0,{elem:"luce",critAdd:15,sub:"cammino_del_prisma_puro",subName:"Cammino del Prisma Puro"},"Insisti sullo stesso punto: la luce brucia."),
 S("spadamante_del_prisma_cammino_del_prisma_puro_2","spadamante_del_prisma","Raggio focalizzato",300,"mag",{pm:7},R("bersaglio",2,5,5),A("singolo"),2.2,{elem:"luce",never_miss:true,sub:"cammino_del_prisma_puro",subName:"Cammino del Prisma Puro"},"Un raggio sottile e senza scampo: non manca mai."),
 // Spadamante / Ombra Luminosa
 S("spadamante_del_prisma_cammino_dell_ombra_lumin_1","spadamante_del_prisma","Bagliore ingannevole",250,"supp",{pm:3},R("se",0,0,0),A("singolo"),0,{buff:{def:0.2,dur:2},retreat:2,sub:"cammino_dell_ombra_lumin",subName:"Cammino dell'Ombra Luminosa"},"Lasci un'immagine residua e ti sposti."),
 S("spadamante_del_prisma_cammino_dell_ombra_lumin_2","spadamante_del_prisma","Passo di luce",300,"fis",{pm:5},R("bersaglio",1,4,4),A("singolo"),1.3,{teleport:true,elem:"luce",status:{id:"cecita",chance:45},hostile:true,sub:"cammino_dell_ombra_lumin",subName:"Cammino dell'Ombra Luminosa"},"Ti teletrasporti sul nemico con un lampo."),
 // Spadamante / Rifrazione
 S("spadamante_del_prisma_cammino_della_rifrazione_1","spadamante_del_prisma","Colpi sdoppiati",250,"fis",{pm:5},R("mischia",1,1,2),A("singolo"),0.7,{hits:3,elem:"luce",sub:"cammino_della_rifrazione",subName:"Cammino della Rifrazione"},"Ogni taglio si moltiplica in un riflesso."),
 S("spadamante_del_prisma_cammino_della_rifrazione_2","spadamante_del_prisma","Moltiplicazione della luce",300,"mag",{pm:6},R("bersaglio",1,3,4),A("cono",2),1.3,{elem:"luce",sub:"cammino_della_rifrazione",subName:"Cammino della Rifrazione"},"La luce si divide in un ventaglio di raggi."),
 // Cacciatore / Pedinamento
 S("cacciatore_di_taglie_specializzazione_nel_ped_1","cacciatore_di_taglie","Attacco dall'ombra",250,"dist",{pt:4},R("arco",2,5,5),A("singolo"),1.6,{backBonus:0.5,critAdd:20,req:"arco",sub:"specializzazione_nel_ped",subName:"Specializzazione nel Pedinamento"},"Un tiro a sorpresa, prima che ti veda."),
 S("cacciatore_di_taglie_specializzazione_nel_ped_2","cacciatore_di_taglie","Predatore invisibile",300,"supp",{pt:4},R("se",0,0,0),A("singolo"),0,{buff:{atk:0.25,def:0.15,dur:2},teleport:true,sub:"specializzazione_nel_ped",subName:"Specializzazione nel Pedinamento"},"Sparisci dalla vista e ricompari sul suo fianco."),
 // Cacciatore / Abbattimento
 S("cacciatore_di_taglie_specializzazione_nell_ab_1","cacciatore_di_taglie","Furia della caccia",250,"fis",{pt:5},R("mischia",1,1,2),A("singolo"),0.7,{hits:3,sub:"specializzazione_nell_ab",subName:"Specializzazione nell'Abbattimento"},"Tre colpi di fila sulla preda, senza darle tregua."),
 S("cacciatore_di_taglie_specializzazione_nell_ab_2","cacciatore_di_taglie","Colpo di abbattimento",300,"fis",{pt:7},R("mischia",1,1,2),A("singolo"),2.3,{mark:{dmgTaken:0.15,dur:2},critAdd:15,sub:"specializzazione_nell_ab",subName:"Specializzazione nell'Abbattimento"},"Colpo da abbattimento: la preda subisce il 15% di danni in più per 2 turni."),
 // Cacciatore / Cattura
 S("cacciatore_di_taglie_specializzazione_nella_c_1","cacciatore_di_taglie","Reti e lacci",250,"supp",{pt:3},R("bersaglio",1,4,4),A("singolo"),0.5,{status:{id:"rallentato",chance:70},hostile:true,sub:"specializzazione_nella_c",subName:"Specializzazione nella Cattura"},"Una rete ben lanciata rallenta la preda."),
 S("cacciatore_di_taglie_specializzazione_nella_c_2","cacciatore_di_taglie","Immobilizzazione precisa",300,"fis",{pt:5},R("bersaglio",1,3,3),A("singolo"),0.9,{status:{id:"immobile",chance:65},hostile:true,sub:"specializzazione_nella_c",subName:"Specializzazione nella Cattura"},"Un lazo preciso lega la preda al suolo.")
);
TAC_PASSIVES.push(
 {id:"pugile_scuola_del_ferro_p",job:"pugile",name:"Muro di muscoli",ap:260,gen:true,mulDef:0.1,mulRsd:0.05,sub:"scuola_del_ferro",subName:"Scuola del Ferro",desc:"Muscoli duri come un muro: +10% difesa, +5% resistenza magica"},
 {id:"pugile_scuola_dell_anguilla_p",job:"pugile",name:"Corpo d'Anguilla",ap:260,gen:true,eva:8,sub:"scuola_dell_anguilla",subName:"Scuola dell'Anguilla",desc:"Il corpo scivola via dai colpi: +8% elusione"},
 {id:"pugile_scuola_della_furia_p",job:"pugile",name:"Non fermarti mai",ap:260,gen:true,mulAtk:0.1,below:0.5,sub:"scuola_della_furia",subName:"Scuola della Furia",desc:"Ferito, non rallenti: +10% attacco sotto metà PF"},
 {id:"vagabondo_sentiero_dell_ombra_p",job:"vagabondo",name:"Uno con l'ombra",ap:260,gen:true,eva:6,critAdd:8,sub:"sentiero_dell_ombra",subName:"Sentiero dell'Ombra",desc:"Meno visibile, più letale: +6% elusione, +8% critico"},
 {id:"vagabondo_sentiero_della_lama_p",job:"vagabondo",name:"Riflessi da duello",ap:260,gen:true,hit:6,mulAtk:0.06,sub:"sentiero_della_lama",subName:"Sentiero della Lama",desc:"Riflessi affilati da duellante: +6% attacco, +6% precisione"},
 {id:"vagabondo_sentiero_della_parola_p",job:"vagabondo",name:"Storia di copertura",ap:260,gen:true,mulRsd:0.1,eva:4,sub:"sentiero_della_parola",subName:"Sentiero della Parola",desc:"Una storia pronta per ogni sospetto: +10% resistenza magica, +4% elusione"},
 {id:"portatore_della_lama_viv_evoluzione_adattiva_p",job:"portatore_della_lama_viv",name:"Riflessi simbiotici",ap:260,gen:true,mulRsd:0.08,mulDef:0.06,sub:"evoluzione_adattiva",subName:"Evoluzione Adattiva",desc:"La lama si adatta ai pericoli: +6% difesa, +8% resistenza magica"},
 {id:"portatore_della_lama_viv_evoluzione_predatoria_p",job:"portatore_della_lama_viv",name:"Predatrice instancabile",ap:260,gen:true,mulAtk:0.1,critAdd:6,sub:"evoluzione_predatoria",subName:"Evoluzione Predatoria",desc:"La fame della lama ti spinge: +10% attacco, +6% critico"},
 {id:"portatore_della_lama_viv_evoluzione_protettiva_p",job:"portatore_della_lama_viv",name:"Guardiana fedele",ap:260,gen:true,mulDef:0.1,healAdd:0.08,sub:"evoluzione_protettiva",subName:"Evoluzione Protettiva",desc:"La lama ti protegge e rimargina: +10% difesa, +8% cure"},
 {id:"lama_runica_scuola_del_passo_p",job:"lama_runica",name:"Rune ovunque",ap:260,gen:true,eva:6,hit:5,sub:"scuola_del_passo",subName:"Scuola del Passo",desc:"Rune sul percorso: +5% precisione, +6% elusione"},
 {id:"lama_runica_scuola_della_barriera_p",job:"lama_runica",name:"Pelle di Rune",ap:260,gen:true,mulDef:0.08,mulRsd:0.08,sub:"scuola_della_barriera",subName:"Scuola della Barriera",desc:"Una barriera sempre accesa: +8% difesa, +8% resistenza magica"},
 {id:"lama_runica_scuola_della_furia_p",job:"lama_runica",name:"Rune ardenti",ap:260,gen:true,mulAtk:0.08,mulMat:0.08,sub:"scuola_della_furia",subName:"Scuola delle Rune Ardenti",desc:"Le rune bruciano sulla pelle: +8% attacco, +8% magia"},
 {id:"spadamante_del_prisma_cammino_del_prisma_puro_p",job:"spadamante_del_prisma",name:"Accumulo risonante",ap:260,gen:true,mulMat:0.1,hit:5,sub:"cammino_del_prisma_puro",subName:"Cammino del Prisma Puro",desc:"La luce si accumula: +10% magia, +5% precisione"},
 {id:"spadamante_del_prisma_cammino_dell_ombra_lumin_p",job:"spadamante_del_prisma",name:"Specchio infranto",ap:260,gen:true,eva:8,critAdd:5,sub:"cammino_dell_ombra_lumin",subName:"Cammino dell'Ombra Luminosa",desc:"Sei difficile da inquadrare: +8% elusione, +5% critico"},
 {id:"spadamante_del_prisma_cammino_della_rifrazione_p",job:"spadamante_del_prisma",name:"Danza dei riflessi",ap:260,gen:true,mulAtk:0.08,eva:5,sub:"cammino_della_rifrazione",subName:"Cammino della Rifrazione",desc:"Ogni passo lascia un riflesso: +8% attacco, +5% elusione"},
 {id:"cacciatore_di_taglie_specializzazione_nel_ped_p",job:"cacciatore_di_taglie",name:"Ombra silenziosa",ap:260,gen:true,eva:6,critAdd:8,sub:"specializzazione_nel_ped",subName:"Specializzazione nel Pedinamento",desc:"Pedini la preda senza farti notare: +6% elusione, +8% critico"},
 {id:"cacciatore_di_taglie_specializzazione_nell_ab_p",job:"cacciatore_di_taglie",name:"Sangue freddo",ap:260,gen:true,mulAtk:0.1,hit:5,sub:"specializzazione_nell_ab",subName:"Specializzazione nell'Abbattimento",desc:"Mano ferma: +10% attacco, +5% precisione"},
 {id:"cacciatore_di_taglie_specializzazione_nella_c_p",job:"cacciatore_di_taglie",name:"Presa salda",ap:260,gen:true,mulDef:0.08,hit:6,sub:"specializzazione_nella_c",subName:"Specializzazione nella Cattura",desc:"Presa sicura: +8% difesa, +6% precisione"}
);

// Mestieri AVANZATI homebrew (parte 4): Sfinge, Ingannatore Antico, Biomanzista, Plasmatore, Semidio, Spettro Guerriero (originali Mythrender)
Object.assign(TAC_JOBS,{"sfinge":{"name":"Sfinge","from":"Sfinge","adv":["mago","chierico"],"role":"Controllo/Incantatore","res":"pm","mov":4,"jmp":3,"spd":1,"hp":1,"atk":0.7,"mat":1.3,"def":0.95,"rsd":1.3,"weapons":["bastone","pugnale"],"armor":["stoffa","leggera"]},"ingannatore_antico":{"name":"Ingannatore Antico","from":"Ingannatore Antico","adv":["ladro","bardo"],"role":"Infiltrato/Controllo","res":"pm","mov":5,"jmp":3,"spd":2,"hp":0.95,"atk":0.95,"mat":1.15,"def":0.85,"rsd":1.1,"weapons":["pugnale","spada"],"armor":["stoffa","leggera"]},"biomanzista":{"name":"Biomanzista","from":"Biomanzista","adv":["chierico","druido"],"role":"Guaritore/Alterazione","res":"pm","mov":4,"jmp":3,"spd":1,"hp":1.1,"atk":0.8,"mat":1.25,"def":1,"rsd":1.2,"weapons":["bastone","mazza","pugnale"],"armor":["stoffa","leggera"]},"plasmatore":{"name":"Plasmatore","from":"Plasmatore","adv":["stregone","artificiere"],"role":"Controllo cinetico","res":"pm","mov":4,"jmp":3,"spd":1,"hp":1,"atk":0.7,"mat":1.3,"def":1,"rsd":1.25,"weapons":["bastone","pugnale"],"armor":["stoffa","leggera"]},"semidio":{"name":"Semidio","from":"Semidio","adv":["guerriero","barbaro"],"role":"Eroe/Combattente divino","res":"pt","mov":5,"jmp":3,"spd":2,"hp":1.3,"atk":1.1,"mat":0.8,"def":1.15,"rsd":1.1,"weapons":["spada","lancia","ascia","mazza"],"armor":["media","pesante"]},"spettro_guerriero":{"name":"Spettro Guerriero","from":"Spettro Guerriero","adv":["monaco","warlock"],"role":"Schermagliatore sfasato","res":"pt","mov":6,"jmp":3,"spd":2,"hp":1,"atk":1.15,"mat":0.7,"def":0.9,"rsd":1.1,"weapons":["spada","pugnale","lancia"],"armor":["stoffa","leggera"]}});
Object.assign(TAC_JOB_KIND_ADV,{"sfinge":["magic",1,4],"ingannatore_antico":["melee",1,1],"biomanzista":["magic",1,4],"plasmatore":["magic",1,4],"semidio":["melee",1,1],"spettro_guerriero":["melee",1,1]});
Object.assign(TAC_PROFILE_ADV,{"sfinge":"difensivo","ingannatore_antico":"cacciatore","biomanzista":"supporto","plasmatore":"difensivo","semidio":"aggressivo","spettro_guerriero":"cacciatore"});
Object.assign(TAC_CLASS_TO_JOB,{"Sfinge":"mago","Ingannatore Antico":"ladro","Biomanzista":"chierico","Plasmatore":"stregone","Semidio":"guerriero","Spettro Guerriero":"monaco"});
TAC_SKILLS.push(
 S("sfinge_1","sfinge","Enigma della Sfinge",160,"mag",{"pm":3},R("bersaglio",1,4,4),A("singolo"),1.5,{"elem":"luce","status":{"id":"silenzio","chance":30}},"Un enigma di luce che brucia la mente e zittisce l'incantatore."),
 S("sfinge_2","sfinge","Sguardo Penetrante",170,"supp",{"pm":3},R("bersaglio",1,4,4),A("singolo"),0,{"hostile":true,"never_miss":true,"mark":{"dmgTaken":0.2,"dur":2}},"Segni il nemico e non manchi mai: subisce il 20% di danni in più per 2 turni."),
 S("sfinge_3","sfinge","Ruggito Ancestrale",190,"mag",{"pm":5},R("se",0,0,0),A("cerchio",2),0.9,{"hostile":true,"push":1,"status":{"id":"paura","chance":30}},"Un ruggito che spinge indietro di 1 cella i nemici vicini e può spaventarli."),
 S("sfinge_4","sfinge","Presenza Regale",200,"supp",{"pm":4},R("bersaglio",0,3,3),A("cerchio",1),0,{"buff":{"def":0.15,"rsd":0.15,"dur":2}},"Un'aura solenne che rinforza gli alleati intorno."),
 S("sfinge_5","sfinge","Sentenza della Sfinge",250,"mag",{"pm":8},R("bersaglio",1,4,4),A("singolo"),2.2,{"elem":"luce","critAdd":15},"Il verdetto finale: un raggio che colpisce senza appello."),
 S("sfinge_stirpe_alata_1","sfinge","Picchiata dal Cielo",220,"mag",{"pm":4},R("bersaglio",2,4,5),A("singolo"),1.5,{"elem":"fulmine","leapTo":true,"sub":"stirpe_alata","subName":"Stirpe Alata"},"Piombi dall'alto sul bersaglio con ali spettrali."),
 S("sfinge_stirpe_alata_2","sfinge","Giustizia Alata",320,"mag",{"pm":6},R("bersaglio",1,4,5),A("linea",3),1.2,{"elem":"luce","ignoreFacing":true,"sub":"stirpe_alata","subName":"Stirpe Alata"},"Un getto di luce attraversa la fila dei nemici."),
 S("sfinge_stirpe_di_pietra_1","sfinge","Pelle di Basalto",210,"supp",{"pm":3},R("se",0,0,0),A("singolo"),0,{"buff":{"def":0.3,"shield":0.2,"dur":2},"sub":"stirpe_di_pietra","subName":"Stirpe di Pietra"},"La pelle si indurisce come roccia per due turni."),
 S("sfinge_stirpe_di_pietra_2","sfinge","Sguardo di Pietra",300,"mag",{"pm":5},R("bersaglio",1,3,4),A("singolo"),1.1,{"hostile":true,"status":{"id":"immobile","chance":50},"sub":"stirpe_di_pietra","subName":"Stirpe di Pietra"},"Il tuo sguardo pietrifica le gambe del nemico."),
 S("sfinge_stirpe_di_sabbia_1","sfinge","Sabbie Vincolanti",220,"mag",{"pm":4},R("bersaglio",1,4,4),A("cerchio",1),0.8,{"hostile":true,"status":{"id":"rallentato","chance":60},"sub":"stirpe_di_sabbia","subName":"Stirpe di Sabbia"},"Sabbie mobili rallentano chi vi resta intrappolato."),
 S("sfinge_stirpe_di_sabbia_2","sfinge","Tempesta di Sabbia",330,"mag",{"pm":7},R("bersaglio",1,3,4),A("cerchio",2),1,{"hostile":true,"status":{"id":"cecita","chance":40},"sub":"stirpe_di_sabbia","subName":"Stirpe di Sabbia"},"Una tempesta accecante investe l'area."),
 S("ingannatore_antico_1","ingannatore_antico","Artigli Nascosti",160,"fis",{"pm":2},R("mischia",1,1,2),A("singolo"),1.3,{"backBonus":0.4},"Lame celate nella manica, letali alle spalle."),
 S("ingannatore_antico_2","ingannatore_antico","Volto Mutevole",170,"supp",{"pm":3},R("se",0,0,0),A("singolo"),0,{"retreat":2,"buff":{"def":0.2,"dur":2}},"Cambi aspetto e ti defili, più difficile da colpire."),
 S("ingannatore_antico_3","ingannatore_antico","Illusione Vivente",190,"mag",{"pm":4},R("bersaglio",1,4,4),A("singolo"),1,{"elem":"ombra","hostile":true,"status":{"id":"paura","chance":40}},"Un'illusione così reale da far indietreggiare."),
 S("ingannatore_antico_4","ingannatore_antico","Menzogna Tessuta",200,"supp",{"pm":4},R("bersaglio",1,4,4),A("cerchio",1),0,{"hostile":true,"status":{"id":"cecita","chance":55}},"Una bugia che confonde la vista dei nemici."),
 S("ingannatore_antico_5","ingannatore_antico","Signore dell'Inganno",250,"fis",{"pm":7},R("bersaglio",2,4,4),A("singolo"),1.9,{"elem":"ombra","teleport":true,"backBonus":0.5},"Sparisci e ricompari dietro il bersaglio, colpendo."),
 S("ingannatore_antico_maschera_del_cortigiano_1","ingannatore_antico","Parola Dolce",210,"supp",{"pm":3},R("bersaglio",1,4,4),A("singolo"),0,{"hostile":true,"status":{"id":"rallentato","chance":70},"mark":{"dmgTaken":0.15,"dur":2},"sub":"maschera_del_cortigiano","subName":"Maschera del Cortigiano"},"Un suggerimento innocuo che rallenta il nemico: subisce il 15% di danni in più per 2 turni."),
 S("ingannatore_antico_maschera_del_cortigiano_2","ingannatore_antico","Padrone delle Corti",310,"supp",{"pm":6},R("bersaglio",0,3,3),A("cerchio",2),0,{"buff":{"atk":0.15,"def":0.15,"dur":2},"status":{"id":"benedizione","chance":60},"sub":"maschera_del_cortigiano","subName":"Maschera del Cortigiano"},"Convinci gli alleati di essere invincibili."),
 S("ingannatore_antico_maschera_del_custode_1","ingannatore_antico","Protezione Segreta",220,"supp",{"pm":4},R("bersaglio",0,3,4),A("singolo"),0,{"buff":{"def":0.25,"shield":0.2,"dur":2},"cleanse":true,"sub":"maschera_del_custode","subName":"Maschera del Custode"},"Ti riveli e copri un alleato, ripulendolo dai mali."),
 S("ingannatore_antico_maschera_del_custode_2","ingannatore_antico","Rivelazione del Custode",300,"fis",{"pm":5},R("mischia",1,1,2),A("singolo"),1.3,{"push":1,"taunt":1,"sub":"maschera_del_custode","subName":"Maschera del Custode"},"Getti la maschera, spingi il nemico indietro di 1 cella e attiri su di te l'attenzione."),
 S("ingannatore_antico_maschera_del_persecutore_1","ingannatore_antico","Approccio dal Buio",220,"fis",{"pm":4},R("mischia",1,1,2),A("singolo"),1.5,{"elem":"ombra","backBonus":0.5,"critAdd":15,"sub":"maschera_del_persecutore","subName":"Maschera del Persecutore"},"Esci dall'ombra su chi non ti ha visto arrivare."),
 S("ingannatore_antico_maschera_del_persecutore_2","ingannatore_antico","Il Volto della Morte",340,"fis",{"pm":8},R("mischia",1,1,2),A("singolo"),2.3,{"elem":"ombra","backBonus":0.6,"critAdd":25,"sub":"maschera_del_persecutore","subName":"Maschera del Persecutore"},"Un affondo mortale nel punto cieco del nemico."),
 S("biomanzista_1","biomanzista","Tocco Vitale",160,"cura",{"pm":3},R("bersaglio",0,2,3),A("singolo"),1,{},"Un tocco che richiude le ferite di un alleato."),
 S("biomanzista_2","biomanzista","Analisi Biologica",170,"supp",{"pm":2},R("bersaglio",1,4,4),A("singolo"),0,{"hostile":true,"never_miss":true,"mark":{"dmgTaken":0.2,"dur":2}},"Individui i punti deboli e non manchi mai: il nemico subisce il 20% di danni in più per 2 turni."),
 S("biomanzista_3","biomanzista","Innesto Adattivo",190,"supp",{"pm":4},R("bersaglio",0,3,3),A("singolo"),0,{"buff":{"atk":0.15,"def":0.15,"rsd":0.15,"dur":3},"status":{"id":"rigenerazione","chance":70}},"Un innesto temporaneo che rinforza e rigenera."),
 S("biomanzista_4","biomanzista","Metabolismo Accelerato",200,"supp",{"pm":4},R("se",0,0,0),A("singolo"),0,{"buff":{"atk":0.2,"dur":2},"status":{"id":"accelerato","chance":100}},"Acceleri il tuo corpo per due turni."),
 S("biomanzista_5","biomanzista","Chirurgia sul Campo",250,"cura",{"pm":8},R("bersaglio",0,3,3),A("cerchio",1),1.3,{"cleanse":true},"Un intervento rapido che cura e purifica più alleati."),
 S("biomanzista_disciplina_del_decadimen_1","biomanzista","Tocco Corruttivo",210,"mag",{"pm":3},R("bersaglio",1,2,3),A("singolo"),1.2,{"elem":"ombra","hostile":true,"status":{"id":"debolezza","chance":60},"sub":"disciplina_del_decadimen","subName":"Disciplina del Decadimento"},"La carne del nemico si inaridisce al tuo tocco."),
 S("biomanzista_disciplina_del_decadimen_2","biomanzista","Decomposizione Accelerata",330,"mag",{"pm":6},R("bersaglio",1,4,4),A("cerchio",1),1,{"elem":"ombra","hostile":true,"status":{"id":"veleno","chance":70},"mark":{"dmgTaken":0.15,"dur":2},"sub":"disciplina_del_decadimen","subName":"Disciplina del Decadimento"},"Una putrefazione rapida avvelena il bersaglio: subisce il 15% di danni in più per 2 turni."),
 S("biomanzista_disciplina_della_mutazio_1","biomanzista","Innesto Rapido",210,"supp",{"pm":3},R("se",0,0,0),A("singolo"),0,{"buff":{"atk":0.25,"def":0.15,"dur":3},"status":{"id":"accelerato","chance":60},"sub":"disciplina_della_mutazio","subName":"Disciplina della Mutazione"},"Un innesto lampo: più forza e più riflessi."),
 S("biomanzista_disciplina_della_mutazio_2","biomanzista","Mutazione Predatrice",340,"fis",{"pm":7},R("mischia",1,1,2),A("singolo"),0.9,{"hits":2,"buff":{"atk":0.2,"dur":2},"sub":"disciplina_della_mutazio","subName":"Disciplina della Mutazione"},"Il corpo mutato colpisce due volte con artigli nuovi."),
 S("biomanzista_disciplina_della_rigener_1","biomanzista","Rigenerazione Empatica",220,"cura",{"pm":4},R("bersaglio",0,3,3),A("singolo"),1.4,{"status":{"id":"rigenerazione","chance":80},"sub":"disciplina_della_rigener","subName":"Disciplina della Rigenerazione"},"Una cura profonda che continua a lavorare nel tempo."),
 S("biomanzista_disciplina_della_rigener_2","biomanzista","Rigenerazione Rapida",330,"cura",{"pm":8},R("bersaglio",0,3,3),A("singolo"),0.6,{"revive":0.25,"sub":"disciplina_della_rigener","subName":"Disciplina della Rigenerazione"},"Riporti in piedi un alleato caduto con un quarto dei PF."),
 S("plasmatore_1","plasmatore","Plasma Mentale",160,"mag",{"pm":3},R("bersaglio",1,4,4),A("singolo"),1.5,{},"Un dardo di pura volontà solidificata."),
 S("plasmatore_2","plasmatore","Barriera Cinetica",170,"supp",{"pm":3},R("bersaglio",0,3,3),A("singolo"),0,{"buff":{"shield":0.3,"dur":2}},"Un guscio di energia assorbe i colpi in arrivo."),
 S("plasmatore_3","plasmatore","Spinta Mentale",190,"mag",{"pm":4},R("bersaglio",1,4,4),A("singolo"),0.8,{"hostile":true,"push":2,"status":{"id":"prono","chance":30}},"Con la mente spingi il nemico indietro di 2 celle."),
 S("plasmatore_4","plasmatore","Onda Psichica",200,"mag",{"pm":5},R("se",0,0,0),A("cerchio",2),1,{"elem":"ombra","hostile":true,"status":{"id":"silenzio","chance":25}},"Un'onda mentale scuote tutti i vicini."),
 S("plasmatore_5","plasmatore","Dominio della Materia",250,"mag",{"pm":8},R("bersaglio",1,4,4),A("cerchio",1),1.7,{"hostile":true,"status":{"id":"immobile","chance":40}},"Pieghi la materia e inchiodi chi sta nell'area."),
 S("plasmatore_disciplina_cinetica_1","plasmatore","Impatto Devastante",220,"mag",{"pm":4},R("bersaglio",1,3,4),A("singolo"),1.6,{"push":1,"sub":"disciplina_cinetica","subName":"Disciplina Cinetica"},"Un colpo mentale con la forza di un maglio: spinge indietro di 1 cella."),
 S("plasmatore_disciplina_cinetica_2","plasmatore","Schianto Cinetico",330,"mag",{"pm":7},R("bersaglio",1,4,4),A("linea",3),1.2,{"push":2,"critAdd":15,"sub":"disciplina_cinetica","subName":"Disciplina Cinetica"},"Un'onda che spinge indietro di 2 celle i nemici in fila."),
 S("plasmatore_disciplina_della_forma_1","plasmatore","Costrutto Temporaneo",210,"supp",{"pm":3},R("se",0,0,0),A("singolo"),0,{"buff":{"def":0.25,"shield":0.2,"dur":3},"status":{"id":"benedizione","chance":50},"sub":"disciplina_della_forma","subName":"Disciplina della Forma"},"Plasmi uno scudo d'energia che dura tre turni."),
 S("plasmatore_disciplina_della_forma_2","plasmatore","Muro di Volontà",320,"supp",{"pm":6},R("bersaglio",1,4,4),A("linea",3),0,{"hostile":true,"taunt":1,"status":{"id":"immobile","chance":55},"sub":"disciplina_della_forma","subName":"Disciplina della Forma"},"Un muro di energia ferma e attira i nemici."),
 S("plasmatore_disciplina_mentale_1","plasmatore","Suggestione Silenziosa",220,"supp",{"pm":4},R("bersaglio",1,4,4),A("singolo"),0,{"hostile":true,"never_miss":true,"status":{"id":"silenzio","chance":70},"sub":"disciplina_mentale","subName":"Disciplina Mentale"},"Una sola parola nella testa del nemico: non manca mai e può zittirlo."),
 S("plasmatore_disciplina_mentale_2","plasmatore","Dominio Mentale",340,"mag",{"pm":8},R("bersaglio",1,4,4),A("singolo"),1.5,{"elem":"ombra","hostile":true,"status":{"id":"paralisi","chance":40},"sub":"disciplina_mentale","subName":"Disciplina Mentale"},"Prendi il controllo della mente e lo blocchi."),
 S("semidio_1","semidio","Sangue Divino",160,"fis",{"pt":2},R("mischia",1,1,2),A("singolo"),1.3,{"elem":"luce"},"Un colpo che porta il bagliore di un antenato."),
 S("semidio_2","semidio","Favore Ancestrale",170,"supp",{"pt":3},R("se",0,0,0),A("singolo"),0,{"buff":{"atk":0.15,"def":0.15,"dur":3},"status":{"id":"rigenerazione","chance":100}},"Gli avi ti sorreggono per tre turni."),
 S("semidio_3","semidio","Duplice Impeto",190,"fis",{"pt":4},R("mischia",1,1,2),A("singolo"),0.9,{"hits":2},"Due colpi in rapida successione."),
 S("semidio_4","semidio","Aura Eroica",200,"supp",{"pt":4},R("se",0,0,0),A("cerchio",2),0,{"buff":{"atk":0.2,"def":0.1,"dur":2}},"La tua presenza esalta chi combatte al tuo fianco."),
 S("semidio_5","semidio","Impresa Leggendaria",250,"fis",{"pt":8},R("mischia",1,1,2),A("singolo"),2.3,{"critAdd":20},"Il colpo che i bardi canteranno per generazioni."),
 S("semidio_retaggio_dell_inganno_1","semidio","Passo Ingannevole",220,"fis",{"pt":3},R("bersaglio",2,4,4),A("singolo"),1,{"teleport":true,"sub":"retaggio_dell_inganno","subName":"Retaggio dell'Inganno"},"Ti sposti tra le linee e colpisci chi non se l'aspetta."),
 S("semidio_retaggio_dell_inganno_2","semidio","Fortuna del Truffatore",300,"fis",{"pt":5},R("mischia",1,1,2),A("singolo"),1.2,{"hostile":true,"status":{"id":"cecita","chance":60},"sub":"retaggio_dell_inganno","subName":"Retaggio dell'Inganno"},"Un colpo sporco che fa mancare il nemico."),
 S("semidio_retaggio_della_guerra_1","semidio","Furia del Campione",220,"fis",{"pt":4},R("mischia",1,1,2),A("singolo"),1.5,{"buff":{"atk":0.15,"dur":2},"sub":"retaggio_della_guerra","subName":"Retaggio della Guerra"},"Colpo trionfale che ti infiamma per due turni."),
 S("semidio_retaggio_della_guerra_2","semidio","Presenza sul Campo",300,"fis",{"pt":5},R("se",0,0,0),A("cerchio",2),0.8,{"hostile":true,"status":{"id":"paura","chance":45},"sub":"retaggio_della_guerra","subName":"Retaggio della Guerra"},"Il tuo urlo di guerra fa tremare i nemici vicini."),
 S("semidio_retaggio_della_luce_1","semidio","Luce che Risana",220,"cura",{"pt":4},R("bersaglio",0,2,3),A("singolo"),1.3,{"cleanse":true,"sub":"retaggio_della_luce","subName":"Retaggio della Luce"},"Una luce calda che cura e ripulisce."),
 S("semidio_retaggio_della_luce_2","semidio","Giudizio Luminoso",320,"fis",{"pt":6},R("bersaglio",1,4,5),A("singolo"),1.7,{"elem":"luce","never_miss":true,"sub":"retaggio_della_luce","subName":"Retaggio della Luce"},"Un raggio di luce pura che non manca mai."),
 S("spettro_guerriero_1","spettro_guerriero","Immagine Sfasata",160,"supp",{"pt":2},R("se",0,0,0),A("singolo"),0,{"buff":{"def":0.2,"dur":2},"status":{"id":"accelerato","chance":50}},"La tua immagine vibra: i colpi faticano a trovarti."),
 S("spettro_guerriero_2","spettro_guerriero","Passo Spettrale",170,"fis",{"pt":3},R("bersaglio",2,4,4),A("singolo"),1,{"elem":"ombra","teleport":true},"Scompari e ricompari accanto al bersaglio, colpendo."),
 S("spettro_guerriero_3","spettro_guerriero","Gemello Spettrale",190,"fis",{"pt":4},R("mischia",1,1,2),A("singolo"),0.85,{"elem":"ombra","hits":2},"Tu e la tua immagine colpite insieme."),
 S("spettro_guerriero_4","spettro_guerriero","Riflesso Ingannevole",200,"fis",{"pt":4},R("se",0,0,0),A("cerchio",1),0.9,{"hostile":true,"status":{"id":"cecita","chance":40}},"Un lampo di riflessi disorienta chi ti sta addosso."),
 S("spettro_guerriero_5","spettro_guerriero","Presenza Frammentata",250,"fis",{"pt":8},R("mischia",1,1,2),A("singolo"),0.8,{"elem":"ombra","hits":3,"backBonus":0.3},"Tre copie di te colpiscono nello stesso istante."),
 S("spettro_guerriero_sentiero_del_predatore_1","spettro_guerriero","Colpo dallo Sfasamento",220,"fis",{"pt":4},R("bersaglio",2,4,4),A("singolo"),1.5,{"elem":"ombra","leapTo":true,"critAdd":10,"sub":"sentiero_del_predatore","subName":"Sentiero del Predatore"},"Sbuchi dallo sfasamento addosso alla preda."),
 S("spettro_guerriero_sentiero_del_predatore_2","spettro_guerriero","Sfasamento Letale",340,"fis",{"pt":8},R("mischia",1,1,2),A("singolo"),2.3,{"elem":"ombra","critAdd":35,"backBonus":0.5,"sub":"sentiero_del_predatore","subName":"Sentiero del Predatore"},"Il colpo che nessun nemico vede arrivare."),
 S("spettro_guerriero_sentiero_del_riflesso_1","spettro_guerriero","Immagine Residua",210,"supp",{"pt":3},R("se",0,0,0),A("singolo"),0,{"buff":{"atk":0.15,"def":0.2,"dur":3},"status":{"id":"accelerato","chance":50},"sub":"sentiero_del_riflesso","subName":"Sentiero del Riflesso"},"Lasci un'immagine che attira i colpi al posto tuo."),
 S("spettro_guerriero_sentiero_del_riflesso_2","spettro_guerriero","Scambio Istantaneo",310,"fis",{"pt":5},R("bersaglio",1,3,4),A("singolo"),1.2,{"teleport":true,"hostile":true,"status":{"id":"paura","chance":30},"sub":"sentiero_del_riflesso","subName":"Sentiero del Riflesso"},"Scambi posto con la tua immagine e colpisci."),
 S("spettro_guerriero_sentiero_della_nebbia_1","spettro_guerriero","Dissolvenza Difensiva",210,"supp",{"pt":3},R("se",0,0,0),A("singolo"),0,{"retreat":2,"buff":{"def":0.25,"shield":0.15,"dur":2},"sub":"sentiero_della_nebbia","subName":"Sentiero della Nebbia"},"Ti dissolvi in nebbia e ti rimetti al riparo."),
 S("spettro_guerriero_sentiero_della_nebbia_2","spettro_guerriero","Nebbia Persistente",310,"fis",{"pt":5},R("se",0,0,0),A("cerchio",2),0.9,{"elem":"gelo","hostile":true,"status":{"id":"rallentato","chance":60},"sub":"sentiero_della_nebbia","subName":"Sentiero della Nebbia"},"Una nebbia gelida frena chi ti circonda.")
);
TAC_REACTIONS.push(
 {"id":"sfinge_r","job":"sfinge","name":"Domanda Fatale","ap":180,"chance":25,"magReduce":0.4,"desc":"Se un incantesimo ti colpisce, un enigma ne attutisce gli effetti."},
 {"id":"ingannatore_antico_r","job":"ingannatore_antico","name":"Riflesso Menzognero","ap":190,"chance":25,"dodge":true,"desc":"A volte il colpo cade su un'immagine che non c'è."},
 {"id":"biomanzista_r","job":"biomanzista","name":"Corpo Rimodellato","ap":190,"chance":30,"heal":0.12,"desc":"Quando vieni colpito, la carne si ricompone in parte."},
 {"id":"plasmatore_r","job":"plasmatore","name":"Mente Corazzata","ap":190,"chance":30,"magReduce":0.4,"desc":"Una barriera mentale riduce il danno magico subito."},
 {"id":"semidio_r","job":"semidio","name":"Volontà Incrollabile","ap":190,"chance":25,"pow":0.8,"desc":"Chi ti colpisce in mischia riceve un contrattacco."},
 {"id":"spettro_guerriero_r","job":"spettro_guerriero","name":"Corpo Instabile","ap":190,"chance":30,"dodge":true,"desc":"Il tuo corpo vibra e a volte il colpo lo attraversa."}
);
TAC_PASSIVES.push(
 {"id":"sfinge_p","job":"sfinge","gen":true,"name":"Sapienza Eterna","ap":190,"mulMat":0.1,"mulRsd":0.08,"desc":"Secoli di segreti affilano la mente: +8% resistenza magica, +10% magia"},
 {"id":"sfinge_stirpe_alata_p","job":"sfinge","name":"Guardiana dei Cieli","ap":230,"gen":true,"desc":"Dall'alto vedi meglio: +10% resistenza magica, +5% precisione","mulRsd":0.1,"hit":5,"sub":"stirpe_alata","subName":"Stirpe Alata"},
 {"id":"sfinge_stirpe_di_pietra_p","job":"sfinge","name":"Statua Vivente","ap":240,"gen":true,"desc":"Ferito, la carne si fa di pietra: +15% difesa sotto metà PF","mulDef":0.15,"below":0.5,"sub":"stirpe_di_pietra","subName":"Stirpe di Pietra"},
 {"id":"sfinge_stirpe_di_sabbia_p","job":"sfinge","name":"Custode di Tombe","ap":230,"gen":true,"desc":"Il deserto guida le tue magie: +8% magia, +5% precisione","hit":5,"mulMat":0.08,"sub":"stirpe_di_sabbia","subName":"Stirpe di Sabbia"},
 {"id":"ingannatore_antico_p","job":"ingannatore_antico","gen":true,"name":"Immunità all'Inganno","ap":190,"eva":6,"mulRsd":0.1,"desc":"Nessuna menzogna ti sfiora: +10% resistenza magica, +6% elusione"},
 {"id":"ingannatore_antico_maschera_del_cortigiano_p","job":"ingannatore_antico","name":"Fascino di Corte","ap":230,"gen":true,"desc":"La parola giusta ti precede: +8% magia, +4% precisione","mulMat":0.08,"hit":4,"sub":"maschera_del_cortigiano","subName":"Maschera del Cortigiano"},
 {"id":"ingannatore_antico_maschera_del_custode_p","job":"ingannatore_antico","name":"Custode Eterno","ap":230,"gen":true,"desc":"Un volto solo, una guardia sempre alta: +10% difesa, +10% resistenza magica","mulDef":0.1,"mulRsd":0.1,"sub":"maschera_del_custode","subName":"Maschera del Custode"},
 {"id":"ingannatore_antico_maschera_del_persecutore_p","job":"ingannatore_antico","name":"Predatore Paziente","ap":240,"gen":true,"desc":"Aspetti il momento giusto: +8% attacco, +8% critico","critAdd":8,"mulAtk":0.08,"sub":"maschera_del_persecutore","subName":"Maschera del Persecutore"},
 {"id":"biomanzista_p","job":"biomanzista","gen":true,"name":"Mutazione Stabile","ap":190,"healAdd":0.1,"mulRsd":0.08,"desc":"Il corpo muta senza cedere: +8% resistenza magica, +10% cure"},
 {"id":"biomanzista_disciplina_del_decadimen_p","job":"biomanzista","name":"Corruzione Progressiva","ap":240,"gen":true,"desc":"Il decadimento affina le tue magie: +10% magia, +5% precisione","mulMat":0.1,"hit":5,"sub":"disciplina_del_decadimen","subName":"Disciplina del Decadimento"},
 {"id":"biomanzista_disciplina_della_mutazio_p","job":"biomanzista","name":"Muscoli Potenziati","ap":230,"gen":true,"desc":"Fibre rinforzate: +10% attacco, +8% difesa","mulAtk":0.1,"mulDef":0.08,"sub":"disciplina_della_mutazio","subName":"Disciplina della Mutazione"},
 {"id":"biomanzista_disciplina_della_rigener_p","job":"biomanzista","name":"Corpo Indistruttibile","ap":240,"gen":true,"desc":"Ferito, la carne si chiude da sola: +15% difesa sotto metà PF","mulDef":0.15,"below":0.5,"sub":"disciplina_della_rigener","subName":"Disciplina della Rigenerazione"},
 {"id":"plasmatore_p","job":"plasmatore","gen":true,"name":"Volontà Assoluta","ap":190,"mulMat":0.1,"mulRsd":0.08,"desc":"La mente si fa più dura: +8% resistenza magica, +10% magia"},
 {"id":"plasmatore_disciplina_cinetica_p","job":"plasmatore","name":"Forza Inarrestabile","ap":240,"gen":true,"desc":"L'impeto cinetico ti spinge: +10% magia, +6% critico","mulMat":0.1,"critAdd":6,"sub":"disciplina_cinetica","subName":"Disciplina Cinetica"},
 {"id":"plasmatore_disciplina_della_forma_p","job":"plasmatore","name":"Forma Perfetta","ap":230,"gen":true,"desc":"I costrutti ti rendono più saldo: +10% difesa, +10% resistenza magica","mulDef":0.1,"mulRsd":0.1,"sub":"disciplina_della_forma","subName":"Disciplina della Forma"},
 {"id":"plasmatore_disciplina_mentale_p","job":"plasmatore","name":"Occhio della Mente","ap":230,"gen":true,"desc":"Leggi i pensieri e non sbagli mira: +6% magia, +8% precisione","hit":8,"mulMat":0.06,"sub":"disciplina_mentale","subName":"Disciplina Mentale"},
 {"id":"semidio_p","job":"semidio","gen":true,"name":"Corpo Semidivino","ap":190,"mulDef":0.1,"healAdd":0.08,"desc":"Il sangue divino ti tempra: +10% difesa, +8% cure"},
 {"id":"semidio_retaggio_dell_inganno_p","job":"semidio","name":"Maestro dell'Inganno","ap":230,"gen":true,"desc":"Sei sempre dove il nemico non guarda: +4% precisione, +6% elusione","eva":6,"hit":4,"sub":"retaggio_dell_inganno","subName":"Retaggio dell'Inganno"},
 {"id":"semidio_retaggio_della_guerra_p","job":"semidio","name":"Invincibile in Battaglia","ap":240,"gen":true,"desc":"Ferito, diventi feroce: +10% attacco, +10% difesa sotto metà PF","mulDef":0.1,"mulAtk":0.1,"below":0.5,"sub":"retaggio_della_guerra","subName":"Retaggio della Guerra"},
 {"id":"semidio_retaggio_della_luce_p","job":"semidio","name":"Aureola Perpetua","ap":230,"gen":true,"desc":"Un'aureola sempre accesa ti sostiene: +8% difesa, +8% resistenza magica, +6% cure","mulDef":0.08,"mulRsd":0.08,"healAdd":0.06,"sub":"retaggio_della_luce","subName":"Retaggio della Luce"},
 {"id":"spettro_guerriero_p","job":"spettro_guerriero","gen":true,"name":"Tre Ombre","ap":190,"eva":6,"mulAtk":0.08,"desc":"Le immagini residue ti rendono sfuggente: +8% attacco, +6% elusione"},
 {"id":"spettro_guerriero_sentiero_del_predatore_p","job":"spettro_guerriero","name":"Predatore tra le Ombre","ap":240,"gen":true,"desc":"Cacci nell'ombra: +8% attacco, +10% critico","critAdd":10,"mulAtk":0.08,"sub":"sentiero_del_predatore","subName":"Sentiero del Predatore"},
 {"id":"spettro_guerriero_sentiero_del_riflesso_p","job":"spettro_guerriero","name":"Riflesso Perfetto","ap":230,"gen":true,"desc":"Il tuo riflesso confonde chi ti attacca: +10% resistenza magica, +5% elusione","mulRsd":0.1,"eva":5,"sub":"sentiero_del_riflesso","subName":"Sentiero del Riflesso"},
 {"id":"spettro_guerriero_sentiero_della_nebbia_p","job":"spettro_guerriero","name":"Intangibile","ap":240,"gen":true,"desc":"Ferito, il corpo si fa evanescente: +10% difesa, +10% resistenza magica sotto metà PF","mulDef":0.1,"mulRsd":0.1,"below":0.5,"sub":"sentiero_della_nebbia","subName":"Sentiero della Nebbia"}
);


const TAC_SKILL_BY_ID = {}; TAC_SKILLS.forEach(s=>TAC_SKILL_BY_ID[s.id]=s);
/* descrizioni generate dai dati reali (potenza, probabilità, durate): non si scrivono a mano */
function tacSkillText(sk){
  const P=v=>Math.round(Math.abs(v)*100)+"%", SG=v=>(v<0?"-":"+")+P(v), out=[], N={atk:"attacco",def:"difesa",rsd:"resistenza"};
  const el={fiamma:"fuoco",gelo:"gelo",fulmine:"fulmine",luce:"luce",ombra:"ombra"};
  if(sk.fam==="cura"&&sk.pow>0) out.push("Cura con potenza "+P(sk.pow)+" (massimo 30% dei PF massimi)");
  else if(sk.pow>0){ const h=sk.hits||1; out.push(h>1?h+" colpi al "+P(sk.pow)+" ciascuno":"Danno "+P(sk.pow)); }
  if(sk.elem&&sk.elem!=="fisico"&&sk.pow>0&&sk.fam!=="cura") out.push("elemento "+(el[sk.elem]||sk.elem));
  if(sk.never_miss) out.push("non manca mai");
  if(sk.ignoreFacing) out.push("ignora l'orientamento");
  if(sk.backBonus) out.push(SG(sk.backBonus)+" alle spalle");
  if(sk.critAdd) out.push("+"+sk.critAdd+"% di critico");
  if(sk.conductive_bonus) out.push(SG(sk.conductive_bonus)+" su bersagli in acqua");
  if(sk.push) out.push("spinge di "+sk.push);
  if(sk.leapTo) out.push("salti accanto al bersaglio");
  if(sk.teleport) out.push("ti sposti in una cella libera nel raggio");
  if(sk.retreat) out.push("arretri fino a "+sk.retreat+" celle senza reazioni");
  if(sk.placeTrap) out.push("posa una trappola che immobilizza");
  if(sk.taunt) out.push("il nemico deve attaccarti per "+sk.taunt+" attivazioni");
  if(sk.revive) out.push("rianima un KO con il "+P(sk.revive)+" dei PF");
  if(sk.cleanse) out.push("rimuove gli stati negativi agli alleati");
  if(sk.mark) out.push("il bersaglio subisce "+SG(sk.mark.dmgTaken)+" danni per "+sk.mark.dur+" attivazioni");
  if(sk.buff){ const b=sk.buff, w=[]; ["atk","def","rsd"].forEach(k=>{ if(b[k]!=null) w.push(SG(b[k])+" "+N[k]); }); if(b.shield) w.push("scudo pari al "+P(b.shield)+" dei PF massimi"); out.push(w.join(", ")+" per "+(b.dur||1)+" attivazioni"); }
  if(sk.status){ const d=TAC_STATUS[sk.status.id], nm=d?d.name:sk.status.id; out.push(sk.status.chance>=100?"applica "+nm:sk.status.chance+"% di "+nm); }
  const t=out.join("; "); return t?t.charAt(0).toUpperCase()+t.slice(1)+".":(sk.desc||"");
}
TAC_SKILLS.forEach(s=>{ s.desc=tacSkillText(s); });

/* ---------- Statistiche di combattimento di un'unita' ----------
   src: {level, str,dex,con,int,wis,cha, weaponTier, weaponPlus, atkGear, defGear, hpGear, dmgGear, job}
   Il mini gioco esistente fornisce gia' tutto questo da rpgDerivedHero. */
function tacDerive(src, jobId){
  const j = TAC_JOBS[jobId || src.job || "guerriero"];
  const P = tacP(src.level);
  const cFor=tacC(src.str), cAgi=tacC(src.dex), cVig=tacC(src.con), cInt=tacC(src.int), cSag=tacC(src.wis), cPre=tacC(src.cha);
  const wMul = 1 + 0.10*(src.weaponTier||0) + 0.03*(src.weaponPlus||0) + 0.012*(src.atkGear||0);
  const u = {
    P, cAgi, cInt, cSag, cPre,
    maxHp: Math.round(P*(120 + 2*(cVig-10))*j.hp) + Math.round(P*1.5*(src.hpGear||0)),
    atk:   Math.round(P*(18 + 0.45*(cFor-10))*j.atk*wMul + P*0.8*(src.dmgGear||0)),
    mat:   Math.round(P*(18 + 0.45*(cInt-10))*j.mat),
    def:   Math.round(P*(6  + 0.30*(cVig-10))*j.def + P*0.5*(src.defGear||0)),
    rsd:   Math.round(P*(6  + 0.30*(cSag-10))*j.rsd),
    spd:   Math.max(6, Math.min(16, Math.round((8 + j.spd + 0.35*(cAgi-10))*100)/100)),
    mov:j.mov, jmp:j.jmp,
    maxPm: Math.round(10 + 1.0*cInt + 0.6*cSag),
    maxPt: 8,
    crit:  Math.max(5, Math.min(25, 5 + cPre/4))
  };
  return u;
}

/* ---------- Facing a 4 direzioni (0=N,1=E,2=S,3=O). Il facing e' del difensore ---------- */
const TAC_DIRS = [[0,-1],[1,0],[0,1],[-1,0]];
function tacFacingClass(att, def){               // def.f = 0..3
  const d = TAC_DIRS[def.f];
  const dot = Math.sign((att.x-def.x))*d[0] + Math.sign((att.y-def.y))*d[1];
  return dot>0 ? "fronte" : dot===0 ? "fianco" : "retro";
}
const TAC_FACING = { fronte:{hit:0, add:0}, fianco:{hit:10, add:0}, retro:{hit:20, add:0.25} };

/* ---------- Altezza ---------- */
function tacHeightBonus(zAtt, zDef){ const d = zAtt - zDef; return d<=0 ? {hit:0,add:0} : {hit:5*Math.min(3,d), add:0.05*Math.min(3,d)}; }
function tacCanStep(zFrom, zTo, jmp){ const d=zTo-zFrom; return d<=jmp && -d<=jmp+3; }
function tacStepCost(terrainCost, zFrom, zTo){ return terrainCost + (zTo-zFrom>=2 ? 1 : 0); }

/* ---------- Colpire e danno (tutte le percentuali sono intere) ---------- */
function tacHitChance(att, def, sk, ctx){            // ctx:{facing,hh,cover,law}
  if(sk && sk.never_miss) return 100;
  const mag = sk && sk.fam==="mag";
  let h = mag ? 90 + Math.round(att.cInt - def.cSag) : 85 + Math.round(2*(att.cAgi - def.cAgi));
  h += ctx.facing.hit + ctx.hh.hit + (att.hitMod||0) - (def.evaMod||0) + (ctx.coverHit||0);
  return Math.max(5, Math.min(95, h));
}
const TAC_MULT_CAP = 1.75;
function tacDamage(att, def, sk, ctx){               // restituisce {min,max,mult}
  const base = (sk && (sk.fam==="mag"||sk.fam==="cura")) ? att.mat : att.atk;
  const pow = sk ? sk.pow : 1;
  let M = 1 + ctx.facing.add + ctx.hh.add + (att.dmgAdd||0) + (def.dmgTaken||0) + (ctx.extra||0);
  M = Math.max(0.25, Math.min(TAC_MULT_CAP, M));
  const aff = ctx.aff==null ? 1 : ctx.aff;           // 1 neutro, 1.5, 0.5, 0, -0.5
  const defv = (sk && sk.fam==="mag") ? def.rsd*(def.rsdMul||1) : def.def*(def.defMul||1);
  const raw = base*pow*M;
  const flat = Math.max(raw*0.15, raw - defv);
  const mid = flat * aff;
  return {min:Math.floor(mid*0.9), max:Math.ceil(mid*1.1), mult:M, aff};
}
function tacRoll(rng, dmg){ return dmg.min + Math.floor(rng()*(dmg.max-dmg.min+1)); }

/* ---------- Charge Time deterministico, senza tick ---------- */
function tacNextActor(units){                        // units vivi: {id,ct,spd,cAgi,ally}
  let best=null;
  for(const u of units){
    const t = (100 - u.ct) / u.spd;
    if(!best || t<best.t-1e-9 || (Math.abs(t-best.t)<1e-9 &&
        (u.spd>best.u.spd || (u.spd===best.u.spd && (u.cAgi>best.u.cAgi ||
        (u.cAgi===best.u.cAgi && ((u.ally&&!best.u.ally) || (u.ally===best.u.ally && u.id<best.u.id)))))))) best={u,t};
  }
  for(const u of units) u.ct += best.t*u.spd;        // tutti avanzano dello stesso tempo
  best.u.ct = best.u.ct; return best.u;              // dopo l'azione: ct -= 100 (chi chiama)
}
function tacSpdOf(base,sb){ let b=0; for(const id in sb) b+=sb[id].spd; return Math.max(3,Math.min(16,Math.round((base+b)*100)/100)); }
function tacForecastDetail(units, n, activeId){      // previsione dei prossimi n turni su copie: simula scadenza degli stati e ricalcolo della velocita
  const c = units.map(u=>{ const sb={}; let b0=0; const stt=u.status||{}; for(const id in stt){ const d=TAC_STATUS[id]; const v=(d&&d.spd)||0; sb[id]={dur:stt[id].dur,spd:v}; b0+=v; }
    const base=u.spd0!=null?u.spd0:(u.spd-b0); return {id:u.id,ct:u.ct,spd:u.spd,cAgi:u.cAgi,ally:u.ally,ref:u,sb,base}; });
  const tick=x=>{ let ch=false; for(const id in x.sb){ const s=x.sb[id]; s.dur--; if(s.dur<=0){ delete x.sb[id]; if(s.spd) ch=true; } } if(ch) x.spd=tacSpdOf(x.base,x.sb); };
  if(activeId!=null){ const a0=c.find(x=>x.id===activeId); if(a0) tick(a0); }
  const out=[]; let T=0;
  for(let i=0;i<n;i++){ const prev=c.map(x=>x.ct); const a=tacNextActor(c); T+=(a.ct-prev[c.indexOf(a)])/a.spd;
    out.push({u:a.ref,spd:a.spd,base:a.base,t:T}); a.ct-=100; tick(a); }
  return out;
}
function tacForecast(units, n, activeId){            // anteprima dei prossimi n turni, senza modificare lo stato
  return tacForecastDetail(units,n,activeId).map(d=>d.u);
}

/* ---------- Mappe (formato compatto) ----------
   h: una stringa per riga con le quote 0-5; t: una stringa per riga con le lettere terreno
   a: schieramento alleati [x,y]; e: nemici [x,y,"famiglia/ruolo",lvDelta] */
const TAC_MAPS = {
  cripta_01:{ name:"Cripta Sommersa", biome:"cripta", w:9,h:9, obj:{k:"annienta"}, law:null,
    z:["000000000","001111100","012222210","012111210","012100210","012111210","012222210","001111100","000000000"],
    t:["sssssssss","srrrrrrrs","srwwwwwrs","srwwswwrs","srwsswwrs","srwwswwrs","srwwwwwrs","srrrrrrrs","sssssssss"],
    a:[[1,7],[2,7],[1,6],[2,6]],
    e:[[6,1,"umanoide/mischia",0],[7,1,"non_morto/mischia",0],[6,2,"non_morto/distanza",-1],[7,2,"non_morto/mago",0]] },
  bosco_02:{ name:"Boschi Corrotti", biome:"bosco", w:9,h:9, obj:{k:"annienta"}, law:null,
    z:["000011000","000112100","001222100","011232110","012333210","011232110","001222100","000121000","000011000"],
    t:["ggfggfggg","gfggfggfg","ggfgrgfgg","gggggfggg","fgrggggrf","gggfgggfg","ggfgrgfgg","gfggggggf","ggggfgggg"],
    a:[[3,8],[4,8],[5,8],[4,7]],
    e:[[4,1,"bestia/mischia",0],[3,2,"bestia/mischia",0],[5,2,"umanoide/distanza",0],[4,3,"umanoide/supporto",0]] },
  fogne_03:{ name:"Fogne di Hollowmark", biome:"fogne", w:9,h:9, obj:{k:"sopravvivi",n:6}, law:"nessuna_magia",
    z:["000000000","000000000","000000000","111111111","000000000","000000000","000000000","000000000","000000000"],
    t:["sssssssss","sppsssspp","sssssssss","wwwwswwww","sssssssss","sssspssss","sppsssspp","sssssssss","sssssssss"],
    a:[[3,7],[4,7],[5,7],[4,8]],
    e:[[1,1,"bestia/mischia",0],[7,1,"umanoide/mischia",0],[4,0,"umanoide/distanza",0],[2,2,"bestia/mischia",0],[6,2,"umanoide/mago",0]] }
};
// 7 nuove mappe + zone di schieramento (tappa 4)
const MAPS7={
miniere_04:{name:"Miniere di Brace",biome:"miniere",w:10,h:10,
 z:["0012332100","0123443210","0123333210","0122222210","0112222110","0011111100","0001111000","0000110000","0000000000","0000000000"],
 t:["llssbbssll","lbcsssssbl","lbssbssbbl","bsbsssbssb","bbssbsssbb","sbssscssbs","lssssbssss","lsbsssssbs","ssgsssgsss","sssssssssl"],
 d:[[3,8],[4,8],[5,8],[6,8],[3,9],[4,9],[5,9],[6,9],[2,8],[7,8],[2,9],[7,9]],a:[[4,8],[5,8],[3,8],[6,8],[4,9],[5,9]],
 e:[[4,1,"costrutto/boss:forgiato",1],[2,3,"umanoide/mischia",0],[7,3,"umanoide/mischia",0],[3,2,"elementale/mago",0],[6,2,"elementale/mago",0]],
 obj:{k:"boss"},law:"no_fiamma",lv:[5,7],par:9},
gelo_05:{name:"Rovine Gelate",biome:"gelo",w:11,h:10,
 z:["32333333323","33332223333","22222222222","22112222112","11111111111","11101111011","00000000000","00000000000","00000000000","00000000000"],
 t:["iirrrsrrrii","irrrcrcrrri","iiirrwwrrii","irrwwiiwwri","iiwwiiiwwii","irsiiwiisri","iiggwwwggii","iggggwggggi","ggggggggggg","ggggggggggg"],
 d:[[3,8],[4,8],[5,8],[6,8],[7,8],[3,9],[4,9],[6,9],[7,9],[2,8],[8,8],[2,9]],a:[[4,8],[6,8],[3,8],[7,8],[5,8],[4,9]],
 e:[[2,2,"bestia/mischia",0],[8,2,"bestia/mischia",0],[3,1,"non_morto/distanza",0],[7,1,"non_morto/distanza",0],[5,2,"non_morto/mago",1]],
 obj:{k:"scorta",vip:[5,9],exit:[5,0]},law:"passo_misurato",lv:[5,7],par:12},
cimitero_06:{name:"Cimitero delle Ceneri",biome:"cimitero",w:10,h:11,
 z:["0001111000","0012222100","0123333210","1233443321","1223333221","0112222110","0111221110","0011111100","0001111000","0000000000","0000000000"],
 t:["ssrrrrrrss","srrtccrrrs","rrrtrrrrrs","rrccrrttrs","rrtrrrcrrr","srrtrrrtrs","srrrrrrrrs","ssrrttrrss","ssrrrrrrss","ssssssssss","ssssssssss"],
 d:[[3,9],[4,9],[5,9],[6,9],[3,10],[4,10],[5,10],[6,10],[2,9],[7,9],[2,10],[7,10]],a:[[4,9],[5,9],[3,9],[6,9],[4,10],[5,10]],
 e:[[1,1,"non_morto/mischia",0],[8,1,"non_morto/mischia",0],[2,2,"umanoide/elite",1],[7,2,"umanoide/elite",1],[4,0,"non_morto/supporto",0]],
 obj:{k:"conquista",zone:[[4,3],[5,3],[4,4],[5,4]],n:3},law:"no_luce",lv:[6,7],par:10},
fortezza_07:{name:"Fortezza Infestata",biome:"fortezza",w:11,h:11,
 z:["00011111000","00122222100","01233333210","12344444321","12345554321","12345554321","12345554321","12344444321","01233333210","00122222100","00011111000"],
 t:["sssssssssss","srrrsssrrrs","srsccsccsrs","ssrsrsssrss","ssrstssstss","sssssssssss","ssrsscssrss","ssrsssrsrss","srsccsccsrs","srrrsstrrrs","ssssrssssss"],
 d:[[3,10],[4,10],[5,10],[6,10],[7,10],[3,9],[4,9],[5,9],[6,9],[7,9],[2,10],[8,10]],a:[[5,10],[4,10],[6,10],[3,10],[7,10],[5,9]],
 e:[[5,4,"non_morto/boss:negromante",1],[3,3,"non_morto/mago",0],[7,3,"non_morto/mago",0],[2,2,"non_morto/distanza",0],[8,2,"non_morto/distanza",0]],
 obj:{k:"boss"},law:"nessuna_cura",lv:[6,8],par:11},
santuario_08:{name:"Santuario delle Radici",biome:"santuario",w:12,h:10,
 z:["000111222333","001122233333","011222333222","112223332221","112223332211","001122221100","000112211000","000011110000","000000000000","000000000000"],
 t:["ggffggffgggg","gfggffggffgg","ggwwffggffgg","ggwfffggwggg","ggffpggwgggg","ggffppgggggg","ggwwggffgggg","ggggggffgggg","gpgggggggggg","gggggggggggg"],
 d:[[0,6],[1,6],[0,7],[1,7],[0,8],[1,8],[0,9],[1,9],[2,8],[2,9],[2,7],[3,9]],a:[[1,7],[1,8],[0,7],[0,8],[1,9],[0,9]],
 e:[[9,1,"costrutto/mischia",0],[10,2,"costrutto/mischia",0],[8,3,"bestia/mischia",0],[10,4,"bestia/mischia",0],[9,5,"umanoide/supporto",1],[10,6,"bestia/elite",1]],
 obj:{k:"fuga",exit:[[10,0],[11,0],[11,1]]},law:"no_oggetti",lv:[7,8],par:12},
ponte_09:{name:"Ponte dei Dannati",biome:"ponte",w:12,h:9,
 z:["000000000000","000000000000","111002200111","111222222111","111222222111","111222222111","111002200111","000000000000","000000000000"],
 t:["vvvvvvvvvvvv","vvvvvvvvvvvv","ssrvvrrvvrss","ssstsssstsss","sgsrsccsrsgs","ssstsssstsss","ssrvvrrvvrss","vvvvvvvvvvvv","vvvvvvvvvvvv"],
 d:[[0,3],[1,3],[2,3],[0,4],[1,4],[2,4],[0,5],[1,5],[2,5],[1,2],[1,6],[2,2]],a:[[1,4],[1,3],[1,5],[0,4],[2,4],[2,3]],
 e:[[10,4,"umanoide/elite",1],[10,3,"umanoide/distanza",0],[10,5,"umanoide/distanza",0],[8,4,"umanoide/mischia",1],[9,2,"umanoide/elite",1],[9,6,"umanoide/mischia",0]],
 obj:{k:"sopravvivi",n:8},law:"nessuna_spinta",lv:[8,9],par:12},
trono_10:{name:"Trono del Discesista",biome:"trono",w:12,h:12,
 z:["000011110000","000122221000","001233332100","012344443210","123455554321","123455554321","123455554321","123455554321","012344443210","001233332100","000122221000","000011110000"],
 t:["ssssssssssss","ssrrssssrrss","srrssrrssrrs","rrrsssssssrr","rrsccsssccsr","ssrrssssrrss","ssrrbbssrrss","rrsccsssccsr","rrrsssssssrr","srrssrrssrrs","ssrrssssrrss","ssssssssssss"],
 d:[[4,11],[5,11],[6,11],[7,11],[4,10],[5,10],[6,10],[7,10],[3,11],[8,11],[3,10],[8,10]],a:[[5,11],[6,11],[4,11],[7,11],[5,10],[6,10]],
 e:[[5,5,"demone/boss:discesista",2],[3,3,"demone/mischia",1],[8,3,"demone/mischia",1],[2,6,"elementale/mago",0],[9,6,"elementale/mago",0]],
 obj:{k:"boss"},law:"duello",lv:[9,10],par:13}
};
const DEPLOY3={cripta_01:[[1,7],[2,7],[3,7],[4,7],[1,6],[2,6],[3,6],[4,6]],bosco_02:[[2,8],[3,8],[4,8],[5,8],[2,7],[3,7],[4,7],[5,7],[6,8],[1,8]],fogne_03:[[2,7],[3,7],[5,7],[6,7],[2,8],[3,8],[4,8],[5,8],[4,7],[6,8]]};


Object.assign(TAC_MAPS,MAPS7);
(function(){ const ex={cripta_01:{lv:[4,6],par:10},bosco_02:{lv:[4,6],par:10},fogne_03:{lv:[4,6],par:12}}; Object.keys(DEPLOY3).forEach(id=>{ TAC_MAPS[id].d=DEPLOY3[id]; Object.assign(TAC_MAPS[id],ex[id]); }); TAC_MAPS.cripta_01.name="Cripta Sommersa"; })();
(function(){ /* 1.172.0: caselle trappola (t) distribuite in 6 mappe, lontane da schieramenti e nemici */
  const pick={cripta_01:2,bosco_02:2,fogne_03:3,miniere_04:2,fortezza_07:3,santuario_08:2};
  Object.keys(pick).forEach(id=>{ const M=TAC_MAPS[id]; if(!M||!M.t) return; const occ=(M.a||[]).concat((M.e||[]).map(e=>[e[0],e[1]])).concat(M.d||[]); const cand=[];
    for(let y=1;y<M.h-1;y++) for(let x=1;x<M.w-1;x++){ const ch=M.t[y][x]; if(ch!=="s"&&ch!=="g") continue; if((()=>{ for(let dy=-2;dy<=2;dy++) for(let dx=-2;dx<=2;dx++){ const r=M.t[y+dy]; const c=r&&r[x+dx]; if(c&&"wbc".indexOf(c)>=0) return true; } return false; })()) continue; /* mai su passaggi obbligati vicino ad acqua o muri */ if(occ.some(o=>Math.abs(o[0]-x)+Math.abs(o[1]-y)<=2)) continue; cand.push([x,y,(x*31+y*17+id.length*7)%23]); }
    cand.sort((a,b)=>a[2]-b[2]); const used=[]; for(const c of cand){ if(used.length>=pick[id]) break; if(used.some(u=>Math.abs(u[0]-c[0])+Math.abs(u[1]-c[1])<3)) continue; used.push(c); const row=M.t[c[1]]; M.t[c[1]]=row.slice(0,c[0])+"t"+row.slice(c[0]+1); } });
})();
const TAC_MAP_ORDER=["cripta_01","bosco_02","fogne_03","miniere_04","gelo_05","cimitero_06","fortezza_07","santuario_08","ponte_09","trono_10"];
function tacParseMap(m){
  const g = [];
  for(let y=0;y<m.h;y++){ const row=[]; for(let x=0;x<m.w;x++){
    const ch = m.t[y][x]; const T = TAC_TERRAINS[ch];
    row.push({x,y,z:+m.z[y][x],ch,terrain:T}); } g.push(row); }
  return {w:m.w,h:m.h,cells:g};
}

/* ---------- Raggio di movimento (Dijkstra) con quote, terreno, unita' ---------- */
function tacReach(map, unit, occupied){              // occupied: Set "x,y" (nemici bloccano, alleati attraversabili)
  const key=(x,y)=>x+","+y, best=new Map(), open=[{x:unit.x,y:unit.y,c:0}]; best.set(key(unit.x,unit.y),0);
  while(open.length){
    open.sort((a,b)=>a.c-b.c); const cur=open.shift();
    if(cur.c>best.get(key(cur.x,cur.y))) continue;
    for(const d of TAC_DIRS){
      const nx=cur.x+d[0], ny=cur.y+d[1];
      if(nx<0||ny<0||nx>=map.w||ny>=map.h) continue;
      const a=map.cells[cur.y][cur.x], b=map.cells[ny][nx];
      if(b.terrain.block) continue;
      if(occupied.has(key(nx,ny))) continue;
      if(!tacCanStep(a.z,b.z,unit.jmp)) continue;
      const c = cur.c + tacStepCost(b.terrain.cost,a.z,b.z);
      if(c>unit.mov) continue;
      const k=key(nx,ny); if(best.has(k) && best.get(k)<=c) continue;
      best.set(k,c); open.push({x:nx,y:ny,c});
    }
  }
  return best;                                        // Map "x,y" -> costo
}
/* Nota: gli alleati NON bloccano il transito ma non si puo' fermarsi su una cella occupata:
   il chiamante filtra le celle di arrivo. Il facing a fine movimento = direzione dell'ultimo passo. */


/* =====================  TAPPA 1: motore di battaglia (puro, senza DOM)  ===================== */
const TAC_ROLES = {
  /* ruoli nemici: moltiplicatori sulle stesse formule del giocatore (DESIGN 4.6) */
  e_mischia:{hp:1.0, atk:1.0, mat:0.5, def:1.0, rsd:0.8, spd:0, mov:4, jmp:2},
  e_distanza:{hp:0.75,atk:1.05,mat:0.6, def:0.8, rsd:0.9, spd:0, mov:4, jmp:3},
  e_mago:    {hp:0.7, atk:0.5, mat:1.15,def:0.7, rsd:1.2, spd:0, mov:4, jmp:2}
};
Object.keys(TAC_ROLES).forEach(k=>{TAC_JOBS[k]=TAC_ROLES[k];});
/* mostro esistente -> [ruolo, mov, jmp, spd, elemento, portata min, portata max, profilo] */
const TAC_MONSTER_TABLE = {
  "Goblin":[ "e_mischia",4,2, 1,"fisico",1,1],
  "Skeleton":["e_mischia",3,2, 0,"fisico",1,1],
  "Dire Wolf":["e_mischia",5,3, 2,"fisico",1,1],
  "Giant Spider":["e_distanza",4,3, 1,"fisico",2,4],
  "Gnoll":["e_mischia",4,2, 0,"fisico",1,1],
  "Orc":["e_mischia",4,2, 0,"fisico",1,1],
  "Hellhound":["e_distanza",5,3, 1,"fiamma",2,4],
  "Wraith":["e_mago",4,4, 1,"ombra",1,4],
  "Stone Golem":["e_mischia",3,1, -2,"fisico",1,1],
  "Troll":["e_mischia",4,2, -1,"fisico",1,1],
  "Ember Elemental":["e_mago",4,2, 0,"fiamma",1,3],
  "Basilisk":["e_distanza",4,2, 0,"fisico",2,4],
  "Dragon Whelp":["e_distanza",5,5, 1,"fiamma",2,5],
  "Lich":["e_mago",3,2, -1,"ombra",1,4],
  "Mimic":["e_mischia",3,1, 0,"fisico",1,1]
};
const TAC_TIER_MUL = {"Comune":1.0,"Non comune":1.08,"Raro":1.18,"Epico":1.32,"Leggendario":1.5};
const TAC_HP_ENEMY = 0.85;

function tacEnemyLevel(heroLevel, depth){ if(heroLevel<=3) return Math.max(1, Math.round(0.7*heroLevel + 1.1*depth - 0.4)); return Math.max(1, Math.round(0.75*heroLevel + 1.5*depth)); }

/* enemy: oggetto di rpgScaleMonster/rpgRollBoss; mon: riga di RPG_MONSTERS (o null per i boss) */
function tacEnemyOpts(enemy, mon, heroLevel, depth){
  const nm = enemy.baseName || enemy.name;
  const row = TAC_MONSTER_TABLE[nm] || (enemy.boss ? ["e_mischia",4,2,0,"fisico",1,1] : ["e_mischia",4,2,0,"fisico",1,1]);
  const tier = mon ? (TAC_TIER_MUL[mon.tier]||1) : 1.3;
  const elite = !!enemy.elite, boss = !!enemy.boss;
  return {
    name: enemy.name, team:"e", job:row[0], level:tacEnemyLevel(heroLevel, depth),
    str:10,dex:10,con:10,int:10,wis:10,cha:10,
    kind: row[0]==="e_mago" ? "magic" : (row[5]>1 ? "ranged" : "melee"),
    rmin:row[5], rmax:row[6], mov:row[1], jmp:row[2], spdAdd:row[3], elem:row[4],
    hpMul: TAC_HP_ENEMY*tier*(elite?1.6:1)*(boss?4:1)*(1+Math.min(0.32,heroLevel*0.009))*((heroLevel<=3&&!boss)?0.82:1), atkMul: (elite?1.2:1)*(boss?1.15:1)*(0.9+0.1*tier)*(1+Math.min(0.08,heroLevel*0.003)),
    sprite: enemy.sprite||"goblin", family: (mon&&mon.family)||"Umanoidi", elite, boss, ref:enemy,
    baseName:nm, skills: (TAC_MON_SKILLS_OF[nm]||(boss?["frantumaossa_o","grido_guerra"]:["randellata"])).slice(), profile: boss?"boss":(TAC_MON_PROFILE[nm]||"aggressivo"), permRegen: nm==="Troll"
  };
}
/* eroe: d = rpgDerivedHero(...); gregario: stats base */
const TAC_JOB_KIND = Object.assign({guerriero:["melee",1,1], mago:["magic",1,4], ladro:["melee",1,1], chierico:["melee",1,1], ranger:["ranged",2,5], barbaro:["melee",1,1]},TAC_JOB_KIND_ADV);
function tacLoadoutOf(tac, klass, level){
  if(!tac||tac.v!==TAC_VERSION){ tac={v:TAC_VERSION,level:level}; const t2={klass:klass,level:level||1}; tacMigrateChar(t2); tac=t2.tac; }
  const sl=tacCleanSlots(tac,level); return {skills:sl.act, rea:sl.rea[0]||null, pas:sl.pas, job:tac.job};
}
function tacHeroOpts(d, tac, items){
  const lo=tacLoadoutOf(tac&&tac.v?tac:null, d.klass, d.level);
  const job = lo.job || TAC_CLASS_TO_JOB[d.klass] || "guerriero";
  const ki = TAC_JOB_KIND[job];
  return {skills:lo.skills, rea:lo.rea, pas:lo.pas, profile:TAC_PROFILE_BY_JOB[job]||"aggressivo",
    name:d.name, team:"a", job, level:d.level, str:d.str,dex:d.dex,con:d.con,int:d.int,wis:d.wis,cha:d.cha,
    weaponTier:d.weaponTier||0, weaponPlus:d.weaponPlus||0, atkGear:d.atkBonus||0, dmgGear:d.dmgBonus||0,
    defGear:Math.max(0,(d.ac||10)-10-Math.floor(((d.dex||10)-10)/2)), hpGear:d.hpBonus||0,
    kind:ki[0], rmin:ki[1], rmax:ki[2], elem:"fisico", sprite:"hero", klass:d.klass, race:d.race, gender:d.gender,
    hpFrac: d.maxHp>0 ? Math.max(0.05, Math.min(1, d.hp/d.maxHp)) : 1, main:true, family:"Umanoidi", hpMul:tacMasteryMul(tac&&tac.v?tac:null), atkMul:tacMasteryMul(tac&&tac.v?tac:null), wk:tacWkOf(items)
  };
}
function tacGregarioOpts(job, name, level){
  const ki = TAC_JOB_KIND[job]; const lo=tacLoadoutOf(null, TAC_JOBS[job].from, level);
  const st = job==="ranger" ? {str:11,dex:15,con:12,int:10,wis:12,cha:10} : {str:15,dex:11,con:14,int:8,wis:10,cha:10};
  return Object.assign({name, team:"a", job, level, kind:ki[0], rmin:ki[1], rmax:ki[2], elem:"fisico", sprite:"hero",
    klass: TAC_JOBS[job].from, skills:lo.skills, rea:lo.rea, pas:lo.pas, profile:TAC_PROFILE_BY_JOB[job]||"aggressivo", race:"Human", gender: name==="Ilda"?"F":"M", family:"Umanoidi", hpFrac:1, hpMul:1, atkMul:1, gregario:true}, st);
}

function tacMapOf(id){ if(!tacMapOf.c) tacMapOf.c={}; return tacMapOf.c[id]||(tacMapOf.c[id]=tacParseMap(TAC_MAPS[id])); }
function tacCell(map,x,y){ return (x<0||y<0||x>=map.w||y>=map.h) ? null : map.cells[y][x]; }
function tacKey(x,y){ return x+","+y; }

function tacMakeUnit(o, id){
  const d = tacDerive(o, o.job);
  const j = TAC_JOBS[o.job];
  const maxHp = Math.max(1, Math.round(d.maxHp*(o.hpMul||1)));
  const spd = Math.max(6, Math.min(16, Math.round((d.spd + (o.spdAdd||0))*100)/100));
  return {
    id, name:o.name, team:o.team, ally:o.team==="a", job:o.job, level:o.level, kind:o.kind, rmin:o.rmin, rmax:o.rmax, elem:o.elem||"fisico",
    sprite:o.sprite, family:o.family||"Umanoidi", boss:!!o.boss, elite:!!o.elite, main:!!o.main, gregario:!!o.gregario,
    klass:o.klass||null, race:o.race||null, gender:o.gender||null,
    maxHp, hp: Math.max(1, Math.round(maxHp*(o.hpFrac==null?1:o.hpFrac))),
    atk:Math.round(d.atk*(o.atkMul||1)), mat:Math.round(d.mat*(o.atkMul||1)), def:d.def, rsd:d.rsd, spd,
    mov:o.mov||j.mov, jmp:o.jmp||j.jmp, cAgi:d.cAgi, cInt:d.cInt, cSag:d.cSag, cPre:d.cPre, crit:d.crit,
    x:0,y:0,f:0, ct:0, alive:true, ref:o.ref||null,
    spd0:spd, pm:d.maxPm, maxPm:d.maxPm, pt:d.maxPt, maxPt:d.maxPt, status:{}, buffs:[], shield:0, shieldDur:0,
    skills:(o.skills||[]).slice(), rea:o.rea||null, pas:(o.pas||[]).slice(), rUsed:false, immune:0, crystal:false, koWin:0, acts:0, used:null,
    profile:o.profile||"aggressivo", baseName:o.baseName||null, summoned:!!o.summoned, member:o.member||null, furia:false, permRegen:!!o.permRegen,
    rangeAdd:(o.kind==="ranged"&&(o.pas||[]).indexOf("occhio_cacciatore")>=0)?1:0, job_:o.job, wk:(o.wk||[]).slice(), kills:0,
    vip:!!o.vip, bossId:o.bossId||null, bossObj:!!o.bossObj, phase:o.bossId?1:0, amm:0, cond:0, fled:false, combo:0
  };
}

/* Crea la battaglia. opt: {seed,mapId,allies:[opts],enemies:[opts],depth,meta} */
function tacCreateBattle(opt){
  const map = tacMapOf(opt.mapId), M = TAC_MAPS[opt.mapId];
  const rng = tacRng(opt.seed);
  const units = []; let n=0;
  const cells=(M.d&&M.d.length?M.d:M.a), start=(M.a&&M.a.length>=opt.allies.length?M.a:cells);
  opt.allies.forEach((o,i)=>{ const u=tacMakeUnit(o,"a"+(++n)); const s0=start[i%start.length]; u.x=s0[0]; u.y=s0[1]; u.f=0; units.push(u); });
  n=0;
  opt.enemies.forEach((o,i)=>{ const u=tacMakeUnit(o,"e"+(++n)); const s0=(o.slot!=null&&M.e[o.slot])?M.e[o.slot]:M.e[i%M.e.length]; u.x=s0[0]; u.y=s0[1]; u.f=2; units.push(u); });
  const obj=Object.assign({k:"annienta"},opt.obj||M.obj||{});
  if(obj.k==="scorta"&&obj.vip){ const vo=Object.assign(tacGregarioOpts("ranger",opt.vipName||"Superstite",Math.max(1,(opt.allies[0]&&opt.allies[0].level)||1)),{vip:true,gregario:true,hpMul:0.8,skills:[],rea:null,pas:[],name:opt.vipName||"Superstite",profile:"difensivo"}); const u=tacMakeUnit(vo,"a"+(++n)); u.x=obj.vip[0]; u.y=obj.vip[1]; u.f=0; u.vip=true; units.push(u); }
  units.forEach(u=>{ u.ct = rng()*25; });
  const laws=(opt.laws!==undefined?opt.laws:(M.law?[M.law]:[])).slice();
  return { v:3, seed:opt.seed, rng:rng.get(), mapId:opt.mapId, units, turnNo:0, active:null, turn:null, over:null,
           depth:opt.depth||1, meta:opt.meta||null, log:[], obj, laws, deploying:!!opt.deploy, round:0, rcAcc:0, hold:0, ammTot:0, condanne:0, lawViol:{}, duel:{},
           potions:opt.potions||0, reinf:(opt.reinf||[]).map(r=>({r:r.r,o:r.o,at:r.at||[],done:0})) };
}
function tacUnit(st,id){ return st.units.find(u=>u.id===id)||null; }
function tacAlive(st,team){ return st.units.filter(u=>u.alive && (!team || u.team===team)); }
function tacAt(st,x,y){ return st.units.find(u=>u.alive && u.x===x && u.y===y)||null; }
function tacRngOf(st){ const r=tacRng(0); r.set(st.rng); return r; }

function tacPathTo(area, u, x, y){
  const out=[]; let k=tacKey(x,y); if(!area.cost.has(k)) return null;
  while(k!==tacKey(u.x,u.y)){ out.unshift(k.split(",").map(Number)); k=area.prev.get(k); if(!k) return null; }
  return out;
}

/* ---- facing, linea di tiro, portate ---- */
function tacDirTo(ax,ay,bx,by){            // direzione cardinale dominante da a verso b
  const dx=bx-ax, dy=by-ay;
  if(Math.abs(dx)>=Math.abs(dy)) return dx>0?1:3; return dy>0?2:0;
}
function tacLos(map, a, b, arc, st){            // a,b:{x,y}; Bresenham, quota occhio = z+1
  const ca=tacCell(map,a.x,a.y), cb=tacCell(map,b.x,b.y);
  let x0=a.x,y0=a.y; const x1=b.x,y1=b.y, dx=Math.abs(x1-x0), dy=Math.abs(y1-y0), sx=x0<x1?1:-1, sy=y0<y1?1:-1;
  let err=dx-dy; const total=Math.max(1,dx+dy); let step=0;
  while(!(x0===x1&&y0===y1)){
    const e2=2*err; if(e2>-dy){err-=dy;x0+=sx;} if(e2<dx){err+=dx;y0+=sy;} step++;
    if(x0===x1&&y0===y1) break;
    const c=tacCell(map,x0,y0); if(!c) return false;
    const t=step/total, lineZ=(ca.z+1)+((cb.z+1)-(ca.z+1))*t;
    const ter=st?tacTer(st,x0,y0):c.terrain;
    if(ter.cover==="full") return false;
    if(c.z > lineZ + (arc?1:0)) return false;
  }
  return true;
}
function tacAttackInfo(st, a, d, fromX, fromY){   // a attacca d, eventualmente da una cella ipotetica
  const map=tacMapOf(st.mapId), ax=fromX==null?a.x:fromX, ay=fromY==null?a.y:fromY;
  if(!d||!d.alive||d.team===a.team) return {ok:false,reason:"Bersaglio non valido"};
  const dist=Math.abs(ax-d.x)+Math.abs(ay-d.y), ca=tacCell(map,ax,ay), cd=tacCell(map,d.x,d.y), dz=Math.abs(ca.z-cd.z);
  if(a.kind==="melee"){
    if(dist!==1) return {ok:false,reason:"Troppo lontano (mischia)"};
    if(dz>2) return {ok:false,reason:"Dislivello troppo alto"};
    return {ok:true,dist};
  }
  const rmax=a.rmax+((a.rangeAdd)||0);
  if(dist<a.rmin) return {ok:false,reason:"Troppo vicino"};
  if(dist>rmax) return {ok:false,reason:"Fuori portata"};
  if(dz>(a.kind==="ranged"?5:4)) return {ok:false,reason:"Dislivello troppo alto"};
  if(!tacLos(map,{x:ax,y:ay},{x:d.x,y:d.y}, a.kind==="ranged", st)) return {ok:false,reason:"Linea di tiro bloccata"};
  return {ok:true,dist};
}
function tacTargetsFrom(st,a,x,y){ return tacAlive(st, a.team==="a"?"e":"a").filter(d=>tacAttackInfo(st,a,d,x,y).ok); }

/* ---- anteprima e risoluzione dell'attacco base ---- */
function tacCalc(st, a, d, fromX, fromY){
  const info=tacAttackInfo(st,a,d,fromX,fromY);
  if(!info.ok) return Object.assign({ok:false},info);
  const c=tacCalcSkill(st,a,tacBasicSkill(a),d,fromX,fromY);
  c.ok=true; c.dist=info.dist; return c;
}

/* ---------- abilita' dei mostri (DESIGN 4.6) ---------- */
function MS(id,name,fam,cost,range,area,pow,extra,desc){ return Object.assign({id,job:"mostro",name,ap:0,fam,cost,range,area,pow,desc:desc||"",elem:"fisico"}, extra||{}); }
const TAC_MON_SKILLS=[
 MS("pugno_sporco","Pugno Sporco","fis",{pt:2},R("mischia",1,1,2),A("singolo"),0.9,{status:{id:"cecita",chance:35}},"Colpo sleale, può accecare."),
 MS("scudo_ossa","Scudo d'Ossa","supp",{pt:2},R("se",0,0,0),A("singolo"),0,{buff:{def:0.3,dur:2}},"+30% difesa."),
 MS("morso","Morso","fis",{pt:2},R("mischia",1,1,2),A("singolo"),1.15,{backBonus:0.25},"+25% alle spalle."),
 MS("balzo","Balzo","fis",{pt:3},R("bersaglio",2,3,3),A("singolo"),1.0,{leapTo:true},"Salta addosso al bersaglio."),
 MS("ragnatela","Ragnatela","dist",{pt:2},R("arco",2,4,5),A("singolo"),0.4,{status:{id:"rallentato",chance:80}},"Rallenta il bersaglio."),
 MS("morso_velenoso","Morso Velenoso","fis",{pt:2},R("mischia",1,1,2),A("singolo"),0.8,{status:{id:"veleno",chance:80}},"Avvelena."),
 MS("lancia_gnoll","Lancia","fis",{pt:2},R("linea",1,2,2),A("linea",2),1.0,{},"Colpisce in linea."),
 MS("risata","Risata Sguaiata","supp",{pt:2},R("bersaglio",1,3,3),A("singolo"),0,{hostile:true,status:{id:"paura",chance:45}},"Incute paura."),
 MS("frantumaossa_o","Colpo Frantumaossa","fis",{pt:3},R("mischia",1,1,2),A("singolo"),1.3,{},"Colpo pesante."),
 MS("grido_guerra","Grido di Guerra","supp",{pt:3},R("se",0,0,0),A("cerchio",2),0,{buff:{atk:0.2,dur:2}},"+20% attacco agli alleati vicini."),
 MS("soffio_brace","Soffio di Brace","dist",{pt:3},R("dir",1,1,5),A("cono",3),0.9,{elem:"fiamma",status:{id:"bruciatura",chance:35}},"Cono di fiamme."),
 MS("morso_ardente","Morso Ardente","fis",{pt:2},R("mischia",1,1,2),A("singolo"),1.0,{elem:"fiamma",status:{id:"bruciatura",chance:35}},"Morso infuocato."),
 MS("tocco_ombra","Tocco d'Ombra","mag",{pm:4},R("bersaglio",1,3,4),A("singolo"),1.0,{elem:"ombra",status:{id:"paura",chance:50}},"Gelo dell'ombra."),
 MS("pugno_sismico","Pugno Sismico","fis",{pt:3},R("se",0,0,0),A("croce",2),0.9,{ignoreFacing:true,status:{id:"prono",chance:30}},"Scuote il terreno a croce."),
 MS("corazza","Corazza","supp",{pt:2},R("se",0,0,0),A("singolo"),0,{buff:{def:0.4,dur:4}},"+40% difesa."),
 MS("randellata","Randellata","fis",{pt:2},R("mischia",1,1,2),A("singolo"),1.3,{},"Colpo brutale."),
 MS("esplosione_brace","Esplosione di Brace","mag",{pm:5},R("bersaglio",1,3,4),A("cerchio",1),1.0,{elem:"fiamma",status:{id:"bruciatura",chance:40}},"Esplosione, raggio 1."),
 MS("sguardo","Sguardo Pietrificante","dist",{pt:3},R("linea",1,4,2),A("linea",4),0.6,{status:{id:"paralisi",chance:50}},"Linea di 4 celle."),
 MS("fiato_corrosivo","Fiato Corrosivo","dist",{pt:2},R("bersaglio",1,3,3),A("singolo"),0.6,{status:{id:"fragilita",chance:70}},"Corrode l'armatura."),
 MS("soffio_drago","Soffio del Drago","dist",{pt:4},R("dir",1,1,5),A("cono",4),1.0,{elem:"fiamma",status:{id:"bruciatura",chance:30}},"Cono di fuoco lungo 4."),
 MS("coda","Colpo di Coda","fis",{pt:2},R("mischia",1,1,2),A("singolo"),1.0,{push:1},"Spinge indietro."),
 MS("silenzio_lich","Silenzio","supp",{pm:4},R("bersaglio",1,4,4),A("singolo"),0,{hostile:true,elem:"ombra",status:{id:"silenzio",chance:70}},"Zittisce i lanciatori."),
 MS("evoca_scheletri","Evoca Scheletri","supp",{pm:8},R("se",0,0,0),A("singolo"),0,{summon:{name:"Skeleton",n:2},once:true},"Richiama due scheletri."),
 MS("dardo_ombra","Dardo d'Ombra","mag",{pm:3},R("bersaglio",1,4,4),A("singolo"),1.1,{elem:"ombra"},"Dardo oscuro."),
 MS("sorpresa","Attacco a Sorpresa","fis",{pt:0},R("mischia",1,1,2),A("singolo"),1.5,{status:{id:"prono",chance:40},once:true},"Il primo colpo è micidiale.")
];
const TAC_MON_SKILL_BY_ID={}; TAC_MON_SKILLS.forEach(s=>TAC_MON_SKILL_BY_ID[s.id]=s);
const TAC_MON_SKILLS_OF={"Goblin":["pugno_sporco"],"Skeleton":["scudo_ossa"],"Dire Wolf":["morso","balzo"],"Giant Spider":["ragnatela","morso_velenoso"],"Gnoll":["lancia_gnoll","risata"],"Orc":["frantumaossa_o","grido_guerra"],"Hellhound":["soffio_brace","morso_ardente"],"Wraith":["tocco_ombra"],"Stone Golem":["pugno_sismico","corazza"],"Troll":["randellata"],"Ember Elemental":["esplosione_brace"],"Basilisk":["sguardo","fiato_corrosivo"],"Dragon Whelp":["soffio_drago","coda"],"Lich":["silenzio_lich","evoca_scheletri","dardo_ombra"],"Mimic":["sorpresa"]};
const TAC_MON_PROFILE={"Goblin":"aggressivo","Skeleton":"difensivo","Dire Wolf":"cacciatore","Giant Spider":"cacciatore","Gnoll":"aggressivo","Orc":"aggressivo","Hellhound":"cacciatore","Wraith":"cacciatore","Stone Golem":"difensivo","Troll":"aggressivo","Ember Elemental":"aggressivo","Basilisk":"cacciatore","Dragon Whelp":"boss","Lich":"supporto","Mimic":"aggressivo"};
const TAC_MON_TRAIL={"Ember Elemental":1};

/* =====================  TAPPA 2: Compagnia e Mestieri (motore puro)  ===================== */
/* Costanti di risorsa (tarate con la revisione di GPT: PT max 8, +2 a attivazione) */
const TAC_PT_MAX=8, TAC_PT_REGEN=2, TAC_PM_REGEN=3, TAC_WAIT_PT=2, TAC_WAIT_PM=3;
const TAC_STATUS_BOSS = {congelamento:0, paura:0, prono:0, immobile:0, paralisi:"dur1", veleno:0.5, rallentato:0.5};

function tacTerrOf(ch,fx){ const k=ch+"|"+(fx||""); if(!tacTerrOf.c) tacTerrOf.c={}; let t=tacTerrOf.c[k]; if(!t){ t=Object.assign({},TAC_TERRAINS[ch]); if(fx==="fire"){ t.burn=0.05; t.fire=true; t.name="Bosco in fiamme"; } if(fx==="ice"){ t.ice=true; } t.ch=ch; tacTerrOf.c[k]=t; } return t; }
function tacTer(st,x,y){ const c=tacCell(tacMapOf(st.mapId),x,y); if(!c) return null; const o=st.tov&&st.tov[x+","+y]; return o?tacTerrOf(o.ch,o.fx):c.terrain; }

/* ---------- abilita': ricerca per id, categorie ---------- */
const TAC_REA_BY_ID={}, TAC_PAS_BY_ID={};
TAC_REACTIONS.forEach(r=>TAC_REA_BY_ID[r.id]=r); TAC_PASSIVES.forEach(p=>TAC_PAS_BY_ID[p.id]=p);
function tacAbilityKind(id){ return TAC_SKILL_BY_ID[id]?"act":TAC_REA_BY_ID[id]?"rea":TAC_PAS_BY_ID[id]?"pas":null; }
function tacAbility(id){ return TAC_SKILL_BY_ID[id]||TAC_REA_BY_ID[id]||TAC_PAS_BY_ID[id]||null; }
function tacJobSkills(job){ return TAC_SKILLS.filter(s=>s.job===job&&!s.sub); }
function tacJobSubSkills(job){ return TAC_SKILLS.filter(s=>s.job===job&&s.sub); }
function tacJobSubPassives(job){ return TAC_PASSIVES.filter(p=>p.job===job&&p.sub); }
const TAC_JOBLV_UNLOCK=[1,2,4,6,9,11,13,15,17,19], TAC_JOBLV_REA=10, TAC_JOBLV_PAS=5;
const TAC_LEVEL_UNLOCK=[1,3,5,8,12,16,22,30,40,50], TAC_LEVEL_REA=14, TAC_LEVEL_PAS=8;     // soglie della migrazione dal livello personaggio
function tacJobXpToReach(n){ return n<=1?0:Math.round(40*Math.pow(n-1,1.5)); }
function tacJobLevelOf(xp){ let n=1; while(n<20 && xp>=tacJobXpToReach(n+1)) n++; return n; }
function tacUnlockedBy(job,jobLv,byLevel){
  const U=byLevel?TAC_LEVEL_UNLOCK:TAC_JOBLV_UNLOCK, out=[];
  tacJobSkills(job).forEach((s,i)=>{ if(jobLv>=U[i]) out.push(s.id); });
  const r=TAC_REACTIONS.find(x=>x.job===job); if(r&&jobLv>=(byLevel?TAC_LEVEL_REA:TAC_JOBLV_REA)) out.push(r.id);
  const p=TAC_PASSIVES.find(x=>x.job===job); if(p&&jobLv>=(byLevel?TAC_LEVEL_PAS:TAC_JOBLV_PAS)) out.push(p.id);
  return out;
}
const TAC_SLOT_MAX={act:3,rea:1,pas:2};
function tacCleanSlots(tac,lvl){
  const m=new Set(tac.mastered), s=tac.slots||{act:[],rea:[],pas:[]}, out={act:[],rea:[],pas:[]}; lvl=lvl||tac.lvl||1; if(lvl>(tac.lvl||0)) tac.lvl=lvl;
  ["rea","pas"].forEach(k=>{ const mx=tacSlotMax(k,lvl); (s[k]||[]).forEach(id=>{ if(m.has(id)&&tacAbilityKind(id)===k&&out[k].indexOf(id)<0&&out[k].length<mx) out[k].push(id); }); });
  /* 1.3.0: tutte le azioni apprese sono utilizzabili (vista derivata: non riscrive i dati salvati) */
  (s.act||[]).forEach(id=>{ if(m.has(id)&&tacAbilityKind(id)==="act"&&out.act.indexOf(id)<0) out.act.push(id); });
  TAC_SKILLS.forEach(sk=>{ if(m.has(sk.id)&&out.act.indexOf(sk.id)<0) out.act.push(sk.id); });
  return out;
}
function tacAutoSlots(tac,lvl){            // riempie gli slot liberi con le abilità padroneggiate del job corrente, poi di altri job
  lvl=lvl||tac.lvl||1; const out=tacCleanSlots(tac,lvl), order=[tac.job].concat(Object.keys(TAC_JOBS).filter(j=>TAC_JOBS[j].from&&j!==tac.job));
  ["act","rea","pas"].forEach(k=>{ order.forEach(j=>{ const list=k==="act"?tacJobSkills(j).map(s=>s.id):k==="rea"?TAC_REACTIONS.filter(r=>r.job===j).map(r=>r.id):TAC_PASSIVES.filter(p=>p.job===j).map(p=>p.id);
    list.forEach(id=>{ if(tac.mastered.indexOf(id)>=0&&out[k].length<tacSlotMax(k,lvl)&&out[k].indexOf(id)<0) out[k].push(id); }); }); });
  return out;
}
/* migrazione di un personaggio: crea l'oggetto tac dal livello (idempotente: se esiste e v===1 non tocca nulla) */
function tacAllPlayerAbilityIds(){ const out=[]; Object.keys(TAC_JOBS).forEach(j=>{ if(!TAC_JOBS[j].from) return; tacJobSkills(j).forEach(x=>out.push(x.id)); tacJobSubSkills(j).forEach(x=>out.push(x.id)); TAC_REACTIONS.filter(r=>r.job===j).forEach(r=>out.push(r.id)); TAC_PASSIVES.filter(p=>p.job===j).forEach(p=>out.push(p.id)); }); return out; }
function tacGrantAll(tac){ /* ripristino 1.148.4: la 1.148.3 le aveva sbloccate tutte per errore. Si tengono solo quelle davvero guadagnate. */
  const keep=new Set(); const lvl=tac.lvl||1;
  Object.keys(tac.jobLv||{}).forEach(j=>tacUnlockedBy(j,tac.jobLv[j],false).forEach(id=>keep.add(id)));
  tacUnlockedBy(tac.job,lvl,true).forEach(id=>keep.add(id));
  Object.keys(tac.ap||{}).forEach(id=>{ const a=tacAbility(id); if(a&&(+tac.ap[id]||0)>=tacApNeed(a)) keep.add(id); });
  tac.mastered=tac.mastered.filter(id=>keep.has(id)); keep.forEach(id=>{ if(tac.mastered.indexOf(id)<0) tac.mastered.push(id); });
}
function tacUpgradePv(h){                    // 1.146.0 -> 1.147.0: aggiunge PA, livello per gli slot e (per le reclute) l'equipaggiamento; non toglie nulla
  const t=h.tac; if(!t.ap||typeof t.ap!=="object") t.ap={}; t.lvl=Math.max(1,h.level||1); if(!h.equipment&&!h.eq) h.eq={};
  if(t.pv===2) tacGrantAll(t); t.slots=tacAutoSlots(t,t.lvl); t.pv=TAC_PV; return true;
}
function tacMigrateChar(h){
  if(h.tac && h.tac.v===TAC_VERSION){ if(h.tac.pv===TAC_PV) return false; return tacUpgradePv(h); }
  const job=TAC_CLASS_TO_JOB[h.klass]||"guerriero", lv=Math.max(1,h.level||1);
  const jl=Math.max(1,Math.min(20,1+Math.floor(lv/3)));
  const tac={v:TAC_VERSION, job, jobLv:{}, jobXp:{}, mastered:tacUnlockedBy(job,lv,true), slots:null, facing:2};
  tac.jobLv[job]=jl; tac.jobXp[job]=tacJobXpToReach(jl);
  tac.ap={}; tac.lvl=lv; tac.slots=tacAutoSlots(tac,lv); tac.pv=TAC_PV; h.tac=tac; if(!h.equipment&&!h.eq) h.eq={}; return true;
}
/* sblocca per livello di mestiere le abilita' del job (si aggiungono alle padroneggiate); ritorna gli id nuovi */
function tacGrantJobUnlocks(tac){
  const added=[]; Object.keys(tac.jobLv).forEach(j=>{ tacUnlockedBy(j,tac.jobLv[j],false).forEach(id=>{ if(tac.mastered.indexOf(id)<0){ tac.mastered.push(id); added.push(id); } }); });
  if(added.length){ const s=tacAutoSlots(tac,tac.lvl); tac.slots=s; } return added;
}
function tacGainJobXp(tac,amount){
  const j=tac.job; tac.jobXp[j]=(tac.jobXp[j]||0)+amount; const nl=tacJobLevelOf(tac.jobXp[j]), old=tac.jobLv[j]||1; let up=false;
  if(nl>old){ tac.jobLv[j]=nl; up=true; }
  const added=tacGrantJobUnlocks(tac); return {up, lv:tac.jobLv[j], added};
}
function tacJobUnlocked(tac,job){ const J=TAC_JOBS[job]; if(!J||!J.from) return false; if(!J.adv) return true; return J.adv.every(b=>((tac.jobLv&&tac.jobLv[b])||0)>=3); }
function tacSetJob(tac,job){
  if(!TAC_JOBS[job]||!TAC_JOBS[job].from||!tacJobUnlocked(tac,job)) return false;
  tac.job=job; if(!tac.jobLv[job]) tac.jobLv[job]=1; if(tac.jobXp[job]==null) tac.jobXp[job]=0;
  tacGrantJobUnlocks(tac); tac.slots=tacAutoSlots(tac,tac.lvl); return true;
}
function tacSetSlot(tac,kind,idx,id,lvl){            // id null: svuota
  lvl=lvl||tac.lvl||1; const s=tacCleanSlots(tac,lvl); const arr=s[kind], mx=tacSlotMax(kind,lvl);
  if(id){ if(tac.mastered.indexOf(id)<0||tacAbilityKind(id)!==kind) return false; const i=arr.indexOf(id); if(i>=0) arr.splice(i,1); if(idx>=mx) return false; arr[Math.min(idx,arr.length)]=id; arr.length=Math.min(arr.length,mx); }
  else arr.splice(idx,1);
  tac.slots=s; return true;
}

/* ---------- reclute ---------- */
const TAC_RECRUIT_COSTS=[300,600,1000,1500,2200,3200,4600,6500], TAC_COMPANY_MAX=8;
const TAC_NAMES_M=["Brenno","Osric","Tobia","Corvin","Edric","Dagan","Lothar","Mirko","Anselmo","Rurik","Valen","Gerolf"], TAC_NAMES_F=["Ilda","Mara","Sira","Edith","Brynja","Elowen","Talia","Nerys","Ottilia","Runa","Vesna","Isaura"];
const TAC_CLASS_PRIMARY={Fighter:["str","con"],Wizard:["int","wis"],Rogue:["dex","cha"],Cleric:["wis","con"],Ranger:["dex","wis"],Barbarian:["str","con"],Bard:["cha","dex"],Druid:["wis","con"],Monk:["dex","wis"],Sorcerer:["cha","con"],Warlock:["cha","con"],Artificer:["int","con"]};
function tacGenRecruit(seed,level,races){
  const r=tacRng(seed>>>0), pick=a=>a[Math.floor(r()*a.length)];
  const klasses=["Fighter","Wizard","Rogue","Cleric","Ranger","Barbarian"], klass=pick(klasses), gender=r()<0.5?"F":"M";
  const lv=Math.max(1,level+Math.floor(r()*3)-1), name=pick(gender==="F"?TAC_NAMES_F:TAC_NAMES_M), race=pick(races||["Human","Elf","Dwarf","Halfling","Dragonborn","Tiefling"]);
  const st={str:9,dex:9,con:10,int:9,wis:9,cha:9}, pr=TAC_CLASS_PRIMARY[klass];
  Object.keys(st).forEach(k=>st[k]+=Math.floor(r()*3));
  st[pr[0]]+=6; st[pr[1]]+=4; const g=Math.floor(lv/2); st[pr[0]]+=Math.floor(g*0.6); st[pr[1]]+=Math.floor(g*0.4);
  const m={id:"c"+(seed>>>0).toString(36), name, race, gender, klass, level:lv, xp:0, str:st.str,dex:st.dex,con:st.con,int:st.int,wis:st.wis,cha:st.cha, hp:1, hired:0};
  tacMigrateChar(m); return m;
}
function tacMemberXpForLevel(l){ return Math.round(60*Math.pow(l,1.65)); }
function tacMemberLevelUp(m){
  let n=0; while(m.level<1000 && m.xp>=tacMemberXpForLevel(m.level+1)){ m.level++; n++; const pr=TAC_CLASS_PRIMARY[m.klass]||["str","con"]; m[pr[m.level%2?0:1]]++; if(m.level%4===0) m[["str","dex","con","int","wis","cha"][m.level%6]]++; }
  return n;
}
function tacMemberOpts(m,inv){
  const job=(m.tac&&m.tac.job)||TAC_CLASS_TO_JOB[m.klass]||"guerriero", lv=m.level;
  const o=tacGregarioOpts(job,m.name,lv);
  Object.assign(o,{ str:m.str,dex:m.dex,con:m.con,int:m.int,wis:m.wis,cha:m.cha, klass:m.klass, race:m.race, gender:m.gender, gregario:false, member:m.id,
    weaponTier:Math.floor(lv/8), weaponPlus:Math.floor(lv/12), dmgGear:Math.floor(lv/8), defGear:Math.floor(lv/4), hpGear:Math.floor(lv/3), gearTag:true });
  if(m.tac){ const s=tacCleanSlots(m.tac,lv); o.skills=s.act.slice(); o.rea=s.rea[0]||null; o.pas=s.pas.slice(); o.hpMul=o.atkMul=tacMasteryMul(m.tac); }
  const items=inv?tacEquippedItems(m,inv):[]; if(items.length){ const g=tacGearStats(items); o.defGear+=g.ac; o.atkGear=(o.atkGear||0)+g.atk; o.dmgGear+=g.dmg; o.hpGear+=g.hp; } o.wk=tacWkOf(items);
  o.hpFrac=m.hp>0?Math.max(0.05,Math.min(1,m.hp)):1;   // m.hp qui è una frazione 0-1 (0 = pieno per le reclute nuove)
  return o;
}

/* ---------- statistiche effettive (stati, buff, passive, terreno) ---------- */
function tacPasCrit(u){ let c=0; (u.pas||[]).forEach(id=>{ const p=TAC_PAS_BY_ID[id]; if(p&&p.gen&&p.critAdd) c+=p.critAdd; }); return c; }
function tacHasPas(u,id){ return !!(u.pas&&u.pas.indexOf(id)>=0); }
let tacEffMemo=null;
function tacEff(st,u){
  if(tacEffMemo){ const m=tacEffMemo.get(u.id); if(m) return m; const r=tacEff0(st,u); tacEffMemo.set(u.id,r); return r; }
  return tacEff0(st,u);
}
function tacEff0(st,u){
  let atkM=1,matM=1,defM=1,rsdM=1,hit=0,eva=0,dmgAdd=0,taken=0,spd=0,healAdd=0;
  const S=u.status; for(const id in S){ const d=TAC_STATUS[id]; if(!d) continue; atkM*=d.atkMul||1; defM*=d.defMul||1; hit+=d.hit||0; eva+=d.eva||0; dmgAdd+=d.dmgAdd||0; taken+=d.dmgTaken||0; spd+=d.spd||0; healAdd+=d.healAdd||0; }
  for(const b of u.buffs){ atkM*=(1+(b.atk||0)); defM*=(1+(b.def||0)); rsdM*=(1+(b.rsd||0)); }
  if(tacHasPas(u,"disciplina")) defM*=1.10; if(tacHasPas(u,"concentrazione")) matM*=1.10; if(tacHasPas(u,"fede")) healAdd+=0.10;
  if(tacHasPas(u,"sangue_selvaggio")&&u.hp<=u.maxHp/2) defM*=1.15;
  if(u.pas){ for(const pid of u.pas){ const p=TAC_PAS_BY_ID[pid]; if(!p||!p.gen) continue; if(p.below&&!(u.hp<=u.maxHp*p.below)) continue;
    atkM*=1+(p.mulAtk||0); matM*=1+(p.mulMat||0); defM*=1+(p.mulDef||0); rsdM*=1+(p.mulRsd||0); hit+=p.hit||0; eva+=p.eva||0; healAdd+=p.healAdd||0; dmgAdd+=p.dmgAdd||0; } }
  if(u.furia) atkM*=1.2;
  if(u.rage) { /* reserved */ }
  return {atk:u.atk*atkM, mat:u.mat*matM, def:u.def*defM, rsd:u.rsd*rsdM, hitMod:hit, evaMod:eva, dmgAdd, dmgTaken:taken, spdAdd:spd, healAdd};
}
function tacRefreshSpd(u){ let s=0; for(const id in u.status){ const d=TAC_STATUS[id]; if(d&&d.spd) s+=d.spd; } u.spd=Math.max(3,Math.min(16,Math.round((u.spd0+s)*100)/100)); }
function tacHasStatus(u,id){ return !!u.status[id]; }
function tacCanMove(u){ const s=u.status||{}; return !(s.congelamento||s.immobile); }
function tacSilenced(u){ return !!u.status.silenzio; }

/* ---------- geometria: portate, aree, linea di tiro, quota ---------- */
function tacLosSt(st,a,b,arc){ return tacLos(tacMapOf(st.mapId),a,b,arc,st); }
function tacIsHostile(sk){ return sk.fam==="fis"||sk.fam==="mag"||sk.fam==="dist"||!!sk.hostile; }
function tacSkillMaxRange(u,sk){ let m=sk.range.max; if(sk.basic) return m; if(sk.range.k==="arco"||(sk.range.k==="bersaglio"&&(sk.fam==="dist"||sk.fam==="mag"))){ if(tacHasPas(u,"occhio_cacciatore")&&sk.fam==="dist") m+=1; } return m; }
function tacRangeLos(sk){ if(sk.range.k==="arco") return "arc"; if(sk.range.k==="bersaglio"&&sk.pow>0&&sk.fam!=="cura"&&!sk.noLos&&!sk.teleport) return "flat"; return null; }
/* la cella (tx,ty) e' un bersaglio di posizione legale per l'abilita' lanciata da (fx,fy)? */
function tacCellInRange(st,u,sk,fx,fy,tx,ty){
  const map=tacMapOf(st.mapId), r=sk.range, ca=tacCell(map,fx,fy), ct=tacCell(map,tx,ty); if(!ca||!ct) return false;
  if(r.k==="se") return tx===fx&&ty===fy;
  const dx=tx-fx, dy=ty-fy, dist=Math.abs(dx)+Math.abs(dy);
  if(r.k==="mischia"||r.k==="dir"){ if(dist!==1) return false; return Math.abs(ca.z-ct.z)<=(r.v||2); }
  let max=tacSkillMaxRange(u,sk); if(!sk.basic&&(r.k==="arco"||r.k==="bersaglio")&&ca.z-ct.z>=2&&sk.pow>0) max+=1;   // raggio con quota: +1 da 2 quote più in alto
  if(dist<r.min||dist>max) return false;
  if(Math.abs(ca.z-ct.z)>(r.v||4)) return false;
  if(r.k==="linea"){ if(dx!==0&&dy!==0) return false; const sx=Math.sign(dx), sy=Math.sign(dy); for(let i=1;i<dist;i++){ const c=tacTer(st,fx+sx*i,fy+sy*i); if(!c||c.cover==="full"||c.block&&c.solid) return false; } return true; }
  const los=tacRangeLos(sk); if(los&&!tacLosSt(st,{x:fx,y:fy},{x:tx,y:ty},los==="arc")) return false;
  return true;
}
function tacRangeCells(st,u,sk,fx,fy){
  fx=fx==null?u.x:fx; fy=fy==null?u.y:fy; const map=tacMapOf(st.mapId), out=[], R=sk.range.k==="se"?0:tacSkillMaxRange(u,sk)+1;
  for(let y=Math.max(0,fy-R);y<=Math.min(map.h-1,fy+R);y++) for(let x=Math.max(0,fx-R);x<=Math.min(map.w-1,fx+R);x++) if(tacCellInRange(st,u,sk,fx,fy,x,y)) out.push([x,y]);
  return out;
}
/* celle colpite: centro (tx,ty), origine del lanciatore (fx,fy) */
function tacAreaCells(st,sk,tx,ty,fx,fy){
  const map=tacMapOf(st.mapId), a=sk.area||{k:"singolo",r:0}, out=[], add=(x,y)=>{ if(tacCell(map,x,y)) out.push([x,y]); };
  if(a.k==="singolo") add(tx,ty);
  else if(a.k==="cerchio"){ for(let dy=-a.r;dy<=a.r;dy++) for(let dx=-a.r;dx<=a.r;dx++) if(Math.abs(dx)+Math.abs(dy)<=a.r) add(tx+dx,ty+dy); }
  else if(a.k==="croce"){ add(tx,ty); for(const d of TAC_DIRS) for(let i=1;i<=a.r;i++) add(tx+d[0]*i,ty+d[1]*i); }
  else if(a.k==="cono"){ const d=TAC_DIRS[tacDirTo(fx,fy,tx,ty)], p=[d[1],d[0]]; for(let k=1;k<=(a.r||3);k++) for(let w=-(k-1);w<=k-1;w++) add(fx+d[0]*k+(d[0]===0?w:0), fy+d[1]*k+(d[1]===0?w:0)); }
  else if(a.k==="linea"){ const d=TAC_DIRS[tacDirTo(fx,fy,tx,ty)]; for(let i=1;i<=a.r;i++) add(fx+d[0]*i,fy+d[1]*i); }
  return out;
}
/* tutto cio' che serve a validare e mostrare un'abilita' */
function tacSkillCost(u,sk){ return {pt:(sk.cost&&sk.cost.pt)||0, pm:(sk.cost&&sk.cost.pm)||0}; }
function tacSkillUsable(st,u,sk){            // risorse, silenzio, requisiti: ritorna null se ok, altrimenti il motivo
  const c=tacSkillCost(u,sk);
  if(c.pm>0&&tacSilenced(u)) return "Silenzio";
  if(c.pt>u.pt) return "PT insufficienti"; if(c.pm>u.pm) return "PM insufficienti";
  if(sk.once&&u.used&&u.used[sk.id]) return "Già usata";
  if(sk.req==="arco"&&u.kind!=="ranged"&&!(u.wk&&u.wk.indexOf("arco")>=0)) return "Richiede un arco";
  if(sk.range.k==="se"&&sk.revive) return null;
  return null;
}
function tacLandingFor(st,u,tx,ty){          // cella libera adiacente al bersaglio più vicina al lanciatore (per i balzi)
  const map=tacMapOf(st.mapId); let best=null,bd=1e9;
  for(const d of TAC_DIRS){ const x=tx+d[0], y=ty+d[1], c=tacCell(map,x,y); if(!c) continue; const t=tacTer(st,x,y); if(t.block) continue; const o=tacAt(st,x,y); if(o&&o!==u) continue; if(tacCrystalAt(st,x,y)) continue; const dd=Math.abs(x-u.x)+Math.abs(y-u.y); if(dd<bd||(dd===bd&&(y<best[1]||(y===best[1]&&x<best[0])))){ bd=dd; best=[x,y]; } }
  return best;
}
function tacCrystalAt(st,x,y){ return st.units.find(c=>!c.alive&&c.crystal&&c.x===x&&c.y===y)||null; }
function tacCellFree(st,x,y,ignore){ const map=tacMapOf(st.mapId), c=tacCell(map,x,y); if(!c) return false; const t=tacTer(st,x,y); if(t.block) return false; const o=tacAt(st,x,y); if(o&&o!==ignore) return false; if(tacCrystalAt(st,x,y)) return false; return true; }
/* legalita' completa di un'abilita' verso la cella (tx,ty) dal punto (fx,fy). Ritorna {ok,reason,cells,targets} */
function tacSkillCheck(st,u,sk,tx,ty,fx,fy){
  fx=fx==null?u.x:fx; fy=fy==null?u.y:fy;
  const why=tacSkillUsable(st,u,sk); if(why) return {ok:false,reason:why};
  if(!tacCellInRange(st,u,sk,fx,fy,tx,ty)) return {ok:false,reason:"Fuori portata o linea bloccata"};
  const cells=tacAreaCells(st,sk,tx,ty,fx,fy);
  if(sk.teleport||sk.retreat){ if(!tacCellFree(st,tx,ty,u)) return {ok:false,reason:"Cella non libera"};
    if(sk.retreat){ const foes=tacAlive(st,u.team==="a"?"e":"a"); const nd=p=>foes.reduce((m,f)=>Math.min(m,Math.abs(f.x-p[0])+Math.abs(f.y-p[1])),99); if(nd([tx,ty])<=nd([fx,fy])) return {ok:false,reason:"Devi allontanarti dai nemici"}; } return {ok:true,cells,targets:[],dest:[tx,ty]}; }
  if(sk.placeTrap){ if(!tacCellFree(st,tx,ty,null)||(st.traps||[]).some(t=>t.x===tx&&t.y===ty)) return {ok:false,reason:"Cella non libera"}; return {ok:true,cells,targets:[]}; }
  if(sk.summon){ const free=[]; for(let dy=-2;dy<=2;dy++)for(let dx=-2;dx<=2;dx++){ if(Math.abs(dx)+Math.abs(dy)<=2&&(dx||dy)&&tacCellFree(st,u.x+dx,u.y+dy,null)) free.push([u.x+dx,u.y+dy]); } if(!free.length) return {ok:false,reason:"Nessuno spazio"}; return {ok:true,cells,targets:[],free}; }
  if(sk.revive){ const c=tacCrystalAt(st,tx,ty); if(!c||c.team!==u.team||c.koWin<=0) return {ok:false,reason:"Nessun alleato caduto"}; return {ok:true,cells,targets:[],crystal:c}; }
  if(sk.leapTo){ const t=tacAt(st,tx,ty); if(!t||t.team===u.team) return {ok:false,reason:"Serve un nemico"}; const l=tacLandingFor(st,u,tx,ty); if(!l) return {ok:false,reason:"Nessun punto di atterraggio"}; return {ok:true,cells,targets:[t],land:l}; }
  const hostile=tacIsHostile(sk), targets=[];
  for(const c of cells){ const t=tacAt(st,c[0],c[1]); if(!t) continue; if(sk.cleanse){ targets.push(t); continue; } if(t===u&&hostile) continue; if(hostile?t.team!==u.team:t.team===u.team) targets.push(t); }
  if(!targets.length) return {ok:false,reason:hostile?"Serve un nemico":"Serve un alleato"};
  /* Provocazione e simili: un solo bersaglio */
  return {ok:true,cells,targets};
}

/* ---------- calcolo di una abilita' su un bersaglio (anteprima = risoluzione) ---------- */
function tacCalcSkill(st,a,sk,d,fx,fy){
  fx=fx==null?a.x:fx; fy=fy==null?a.y:fy;
  const map=tacMapOf(st.mapId), ca=tacCell(map,fx,fy), cd=tacCell(map,d.x,d.y), td=tacTer(st,d.x,d.y);
  const ea=tacEff(st,a), ed=tacEff(st,d);
  const fam=sk.fam, mag=fam==="mag", heal=fam==="cura";
  const ign=!!sk.ignoreFacing||(sk.area&&sk.area.k!=="singolo"&&sk.area.k!=="linea"&&sk.range.k!=="mischia");
  const fc=ign?"fronte":tacFacingClass({x:fx,y:fy},{x:d.x,y:d.y,f:d.f==null?2:d.f});
  const facing=TAC_FACING[fc], hh=tacHeightBonus(ca.z,cd.z);
  const cover=(sk.range.k!=="mischia"&&sk.range.k!=="se"&&td.cover==="light"&&!ign)?-10:0;
  let extra=0; if(sk.backBonus&&fc==="retro") extra+=sk.backBonus;
  if(sk.elem==="fulmine"&&sk.conductive_bonus&&td.conductive) extra+=sk.conductive_bonus;
  const A={cAgi:a.cAgi,cInt:a.cInt,atk:ea.atk,mat:ea.mat,hitMod:ea.hitMod,dmgAdd:ea.dmgAdd}, D={cAgi:d.cAgi,cSag:d.cSag,def:ed.def,rsd:ed.rsd,evaMod:ed.evaMod+(td.evaMod||0),dmgTaken:ed.dmgTaken};
  const hit=tacHitChance(A,D,{fam:mag?"mag":(fam==="dist"?"dist":"fis"),never_miss:sk.never_miss},{facing,hh,coverHit:cover});
  const elem=sk.elem||"fisico", aff0=(TAC_FAMILY_AFFINITY[d.family]||{})[elem], aff=aff0==null?1:aff0;
  const out={ok:true,hit,facing:fc,hh,cover,aff,elem,crit:Math.round(a.crit+(sk.critAdd||0)+tacPasCrit(a)+((tacHasPas(a,"opportunista")&&fc!=="fronte")?15:0))};
  if(sk.pow>0&&!heal){
    const dm=tacDamage(A,D,{fam:mag?"mag":"fis",pow:sk.pow},{facing,hh,aff,extra});
    const hits=sk.hits||1; out.hits=hits; out.min=Math.max(0,dm.min); out.max=Math.max(0,dm.max); out.mult=dm.mult;
    out.critMin=Math.floor(dm.min*1.5); out.critMax=Math.floor(dm.max*1.5);
    out.lethal=d.hp+d.shield<=dm.min*hits&&aff>0; out.mayKill=d.hp+d.shield<=dm.max*hits&&aff>0;
  } else if(heal){
    const raw=ea.mat*sk.pow*(1+ea.healAdd), cap=Math.floor(d.maxHp*0.30);
    out.min=Math.min(cap,Math.floor(raw*0.9)); out.max=Math.min(cap,Math.ceil(raw*1.1)); out.heal=true; out.hit=100;
  } else { out.min=0; out.max=0; }
  if(sk.status){ out.statusId=sk.status.id; out.statusChance=tacStatusChance(st,a,d,sk.status.id,sk.status.chance,mag); }
  return out;
}
function tacStatusChance(st,a,d,id,base,magic){
  if(!tacIsHostileStatus(id)) return 100;
  let p=base+Math.round(magic?(a.cInt-d.cSag):(a.cPre-d.cPre)); p=Math.max(10,Math.min(90,p));
  if(base>=100) p=100;
  const R=d.boss&&TAC_STATUS_BOSS[id]; if(R===0) return 0; if(typeof R==="number") p=Math.round(p*R);
  if(d.status[id]) return p; if((id==="congelamento"||id==="paralisi"||id==="immobile")&&d.immune>0) return 0;
  return p;
}
function tacIsHostileStatus(id){ const s=TAC_STATUS[id]; return !(s&&s.good); }
function tacPreviewSkill(st,u,sk,tx,ty){
  const ck=tacSkillCheck(st,u,sk,tx,ty); if(!ck.ok) return ck;
  const out={ok:true,cells:ck.cells,rows:[],land:ck.land||null,dest:ck.dest||null};
  (ck.targets||[]).forEach(t=>{ out.rows.push({unit:t,calc:tacCalcSkill(st,u,sk,t,ck.land?ck.land[0]:null,ck.land?ck.land[1]:null)}); });
  return out;
}

/* ---------- risoluzione: danno, stati, reazioni, KO ---------- */
function tacKill(st,d,ev,killer){
  if(!d.alive) return; d.alive=false; d.hp=0; d.status={}; d.buffs=[]; d.shield=0;
  if(d.team==="a"){ d.crystal=true; d.koWin=3; } else d.crystal=false;
  ev.push({t:"ko",id:d.id,crystal:d.crystal});
  if(killer&&killer.alive&&killer!==d){ killer.pm=Math.min(killer.maxPm,killer.pm+2); killer.kills=(killer.kills||0)+1; killer.combo=Math.min(10,(killer.combo||0)+1); }
}
function tacSelfDamage(st,d,amount,ev,src){          // danni diretti senza difesa (cadute, stati periodici, trappole)
  amount=Math.max(0,Math.round(amount)); if(!amount||!d.alive) return 0;
  const sh=Math.min(d.shield,amount); d.shield-=sh; const real=amount-sh; d.hp=Math.max(0,d.hp-real);
  ev.push({t:"dot",id:d.id,dmg:amount,hp:d.hp,src:src||"dot"}); if(d.hp<=0) tacKill(st,d,ev,null); return amount;
}
function tacHeal(st,d,amount,ev,by){ amount=Math.max(0,Math.min(Math.round(amount),d.maxHp-d.hp)); d.hp+=amount; ev.push({t:"heal",id:by?by.id:d.id,target:d.id,amt:amount,hp:d.hp}); return amount; }
function tacAddStatus(st,d,id,dur,by,ev,force){
  const S=TAC_STATUS[id]; if(!S||!d.alive) return false;
  let dd=dur||S.dur; if(d.boss&&id==="paralisi") dd=1;
  if(S.stun&&!force){ if(d.immune>0) return false; if(d.boss&&TAC_STATUS_BOSS[id]===0) return false; }
  const cur=d.status[id]; if(cur&&cur.dur>=dd){ if(by) cur.by=by; return true; }
  d.status[id]={dur:dd,by:by||null}; if(S.spd) tacRefreshSpd(d);
  ev.push({t:"status",id:d.id,st:id,on:true,name:S.name}); return true;
}
function tacRemoveStatus(st,d,id,ev){ if(!d.status[id]) return; const S=TAC_STATUS[id]; delete d.status[id]; if(S&&S.spd) tacRefreshSpd(d); ev.push({t:"status",id:d.id,st:id,on:false,name:S?S.name:id}); }
function tacPushUnit(st,d,fromX,fromY,cells,ev,rng){          // spinta di 'cells' celle lontano da (fromX,fromY)
  const map=tacMapOf(st.mapId); for(let i=0;i<cells;i++){
    const dir=Math.abs(d.x-fromX)>=Math.abs(d.y-fromY)?[Math.sign(d.x-fromX)||1,0]:[0,Math.sign(d.y-fromY)||1];
    const nx=d.x+dir[0], ny=d.y+dir[1], c=tacCell(map,nx,ny), here=tacCell(map,d.x,d.y);
    if(!c){ tacSelfDamage(st,d,d.maxHp*0.05,ev,"urto"); return; }
    const t=tacTer(st,nx,ny);
    if(t.id==="lava"){ tacSelfDamage(st,d,d.maxHp*0.25,ev,"lava"); return; }
    if(t.void){ tacSelfDamage(st,d,d.maxHp*0.35,ev,"precipizio"); if(d.alive) tacAddStatus(st,d,"prono",1,null,ev); return; }
    if(t.block){ tacSelfDamage(st,d,d.maxHp*0.05,ev,"urto"); return; }
    const o=tacAt(st,nx,ny); if(o||tacCrystalAt(st,nx,ny)){ tacSelfDamage(st,d,d.maxHp*0.05,ev,"urto"); if(o) tacSelfDamage(st,o,o.maxHp*0.05,ev,"urto"); return; }
    const drop=here.z-c.z; const from=[d.x,d.y]; d.x=nx; d.y=ny; ev.push({t:"push",id:d.id,from,to:[nx,ny]});
    if(drop>=3){ tacSelfDamage(st,d,d.maxHp*0.04*(drop-2),ev,"caduta"); if(d.alive&&drop>=4) tacAddStatus(st,d,"prono",1,null,ev); }
    if(!d.alive) return; if(tacEnterEffects(st,d,[nx,ny],ev,rng)) return;
  }
}
/* effetti di ingresso in una cella: trappole. Ritorna true se l'unita' e' stata fermata */
function tacEnterEffects(st,u,cell,ev,rng){
  const x=cell[0], y=cell[1], t=tacTer(st,x,y); let hit=false;
  if(t.trap&&!(st.tdone&&st.tdone[x+","+y])){ st.tdone=st.tdone||{}; st.tdone[x+","+y]=1; hit=true; tacSelfDamage(st,u,u.maxHp*0.10,ev,"trappola"); if(u.alive) tacAddStatus(st,u,"immobile",1,null,ev); ev.push({t:"trap",x,y,id:u.id}); }
  const tr=(st.traps||[]).findIndex(q=>q.x===x&&q.y===y&&q.team!==u.team);
  if(tr>=0){ st.traps.splice(tr,1); hit=true; tacAddStatus(st,u,"immobile",1,null,ev); tacSelfDamage(st,u,u.maxHp*0.06,ev,"trappola"); ev.push({t:"trap",x,y,id:u.id}); }
  return hit;
}
/* ---- reazioni ---- */
function tacReactReady(u){ return u.alive&&u.rea&&!u.rUsed&&u.pt>=1; }
function tacReactPay(u){ u.pt-=1; u.rUsed=true; }
/* prima del colpo: Schivata e Scudo Magico. ritorna {dodged, magRed} */
function tacReactPre(st,att,d,sk,rngv,ev){
  const out={dodged:false,magRed:1}; if(!tacReactReady(d)) return out;
  const R=TAC_REA_BY_ID[d.rea]; if(!R) return out; const phys=sk.fam!=="mag";
  if(R.dodge&&phys&&rngv()*100<R.chance){ tacReactPay(d); out.dodged=true; ev.push({t:"react",id:d.id,kind:"schivata",name:R.name}); }
  else if(R.magReduce&&!phys&&rngv()*100<R.chance){ tacReactPay(d); out.magRed=1-R.magReduce; ev.push({t:"react",id:d.id,kind:"scudo_magico",name:R.name}); }
  return out;
}
function tacReactPost(st,att,d,sk,dist,rngv,ev){
  /* Furia Reattiva: sotto il 30% PF (una volta per battaglia, senza PT) */
  if(d.alive&&d.rea==="furia_reattiva"&&!d.furia&&d.hp<=d.maxHp*0.30){ d.furia=true; ev.push({t:"react",id:d.id,kind:"furia",name:"Furia Reattiva"}); }
  if(!att.alive) return;
  if(d.alive&&tacReactReady(d)){
    const R=TAC_REA_BY_ID[d.rea];
    if(R&&R.pow&&dist!=null){
      const melee=dist===1, ok=R.range?(d.kind==="ranged"&&dist>=d.rmin&&dist<=d.rmax+(tacHasPas(d,"occhio_cacciatore")?1:0)&&tacLosSt(st,d,att,true)):(melee&&d.kind==="melee"||melee&&d.kind==="magic");
      if(ok&&rngv()*100<R.chance){ tacReactPay(d);
        const A=tacEff(st,d), Dd=tacEff(st,att), fc=tacFacingClass({x:d.x,y:d.y},{x:att.x,y:att.y,f:att.f}), facing=TAC_FACING[fc]; const ca=tacCell(tacMapOf(st.mapId),d.x,d.y), cd=tacCell(tacMapOf(st.mapId),att.x,att.y);
        const dm=tacDamage({cAgi:d.cAgi,atk:A.atk,mat:A.mat,dmgAdd:A.dmgAdd},{def:Dd.def,rsd:Dd.rsd,dmgTaken:Dd.dmgTaken},{fam:"fis",pow:R.pow},{facing,hh:tacHeightBonus(ca.z,cd.z),aff:1});
        const dmg=tacRoll(rngv,dm); const sh=Math.min(att.shield,dmg); att.shield-=sh; att.hp=Math.max(0,att.hp-(dmg-sh));
        ev.push({t:"react",id:d.id,kind:"contrattacco",name:R.name,target:att.id,dmg,hp:att.hp}); if(att.hp<=0) tacKill(st,att,ev,d); }
    }
  }
  if(!d.alive) return;
  /* Intercessione: un chierico alleato cura chi e' stato colpito */
  for(const h of st.units){ if(h===d||!h.alive||h.team!==d.team||h.rea!=="intercessione"||!tacReactReady(h)) continue; if(Math.abs(h.x-d.x)+Math.abs(h.y-d.y)>4) continue; if(d.hp>=d.maxHp) continue;
    if(rngv()*100<TAC_REA_BY_ID.intercessione.chance){ tacReactPay(h); ev.push({t:"react",id:h.id,kind:"intercessione",name:"Intercessione",target:d.id}); tacHeal(st,d,d.maxHp*TAC_REA_BY_ID.intercessione.heal,ev,h); break; } }
}
/* ---- un colpo di abilita' su un bersaglio ---- */
function tacHitOne(st,u,sk,d,ev,rngv,ctx){
  const c=tacCalcSkill(st,u,sk,d,ctx.fx,ctx.fy), dist=Math.abs(u.x-d.x)+Math.abs(u.y-d.y);
  const rollHit=rngv(); const hits=sk.hits||1; let total=0, any=false, crit=false, dodged=false;
  for(let i=0;i<hits&&d.alive;i++){
    const r1=i===0?rollHit:rngv(); const hit=r1*100<c.hit;
    if(!hit){ ev.push({t:"dmg",id:u.id,target:d.id,hit:false,dmg:0,hp:d.hp,elem:c.elem,facing:c.facing,i}); continue; }
    const pre=tacReactPre(st,u,d,sk,rngv,ev); if(pre.dodged){ dodged=true; ev.push({t:"dmg",id:u.id,target:d.id,hit:false,dmg:0,hp:d.hp,elem:c.elem,facing:c.facing,dodged:true,i}); continue; }
    let dmg=tacRoll(rngv,{min:c.min,max:c.max}); const cr=rngv()*100<c.crit; if(cr){ dmg=Math.floor(dmg*1.5); crit=true; }
    if(pre.magRed!==1) dmg=Math.floor(dmg*pre.magRed);
    if(c.aff<0){ const heal=Math.min(d.maxHp-d.hp,Math.floor(dmg*0.5)); if(heal>0){ d.hp+=heal; ev.push({t:"heal",id:u.id,target:d.id,amt:heal,hp:d.hp,absorb:true}); } continue; }
    const sh=Math.min(d.shield,dmg); d.shield-=sh; d.hp=Math.max(0,d.hp-(dmg-sh)); total+=dmg; any=true;
    ev.push({t:"dmg",id:u.id,target:d.id,hit:true,dmg,sh,crit:cr,hp:d.hp,elem:c.elem,facing:c.facing,aff:c.aff,i});
    if(d.hp<=0){ tacKill(st,d,ev,u); break; }
    tacReactPost(st,u,d,sk,dist,rngv,ev);
  }
  if(any&&d.alive){
    if(sk.status){ const sc=c.statusChance, r2=rngv(); if(r2*100<sc) tacAddStatus(st,d,sk.status.id,sk.status.dur,u.id,ev); }
    if(sk.mark){ tacAddStatus(st,d,"marchio",sk.mark.dur,u.id,ev,true); }
    if(sk.push) tacPushUnit(st,d,u.x,u.y,sk.push,ev,rngv);
  }
  if(any&&d.alive&&sk.elem==="fulmine") ctx.chainFrom&&ctx.chainFrom.push(d);
  return {any,total,crit,dodged};
}
/* ---- terreno e elementi: reazioni (R22) ---- */
function tacTerrainElement(st,u,sk,cells,ev){
  if(!sk.elem||sk.elem==="fisico") return;
  const set=(x,y,ch,fx,dur)=>{ st.tov=st.tov||{}; st.tov[x+","+y]={ch,fx:fx||null,until:st.turnNo+dur}; ev.push({t:"terrain",x,y,ch,fx:fx||null}); };
  for(const c of cells){ const t=tacTer(st,c[0],c[1]); if(!t) continue; const k=c[0]+","+c[1];
    if(sk.elem==="fiamma"){
      if(t.id==="bosco"&&!(t.fire)) set(c[0],c[1],"f","fire",8);
      else if(t.id==="ghiaccio"){ set(c[0],c[1],"w",null,99); }
      else if(t.id==="palude"&&!(st.tdone&&st.tdone["g"+k])){ st.tdone=st.tdone||{}; st.tdone["g"+k]=1; set(c[0],c[1],"g",null,99); ev.push({t:"boom",x:c[0],y:c[1]});
        for(const o of st.units){ if(o.alive&&Math.abs(o.x-c[0])+Math.abs(o.y-c[1])<=1) tacSelfDamage(st,o,o.maxHp*0.12,ev,"gas"); } }
    } else if(sk.elem==="gelo"){ if(t.id==="acqua_bassa") set(c[0],c[1],"i","ice",8); }
  }
}
function tacChainLightning(st,u,sk,firstHits,ev,rngv,done){
  const set=new Set((done||[]).map(x=>x.id)); let jumps=0;
  for(const h of firstHits){ const th=tacTer(st,h.x,h.y); if(!th||!th.conductive) continue;
    for(const d of TAC_DIRS){ if(jumps>=3) return; const o=tacAt(st,h.x+d[0],h.y+d[1]); if(!o||set.has(o.id)||o===u) continue; const to=tacTer(st,o.x,o.y); if(!to||!to.conductive) continue;
      set.add(o.id); jumps++; const eo=tacEff(st,u), ed=tacEff(st,o);
      const dm=tacDamage({cAgi:u.cAgi,atk:eo.atk,mat:eo.mat,hitMod:0,dmgAdd:eo.dmgAdd},{def:ed.def,rsd:ed.rsd,dmgTaken:ed.dmgTaken},{fam:"mag",pow:sk.pow*0.5},{facing:TAC_FACING.fronte,hh:{hit:0,add:0},aff:1});
      const dmg=tacRoll(rngv,dm); const sh=Math.min(o.shield,dmg); o.shield-=sh; o.hp=Math.max(0,o.hp-(dmg-sh)); ev.push({t:"dmg",id:u.id,target:o.id,hit:true,dmg,hp:o.hp,elem:"fulmine",chain:true,facing:"fronte"}); if(o.hp<=0) tacKill(st,o,ev,u); } }
}
/* ---- esecuzione di un'abilita' ---- */
function tacExecSkill(st,u,sk,tx,ty,ev,rngv){
  const ck=tacSkillCheck(st,u,sk,tx,ty); const c=tacSkillCost(u,sk); u.pt-=c.pt; u.pm-=c.pm; if(sk.once){ u.used=u.used||{}; u.used[sk.id]=1; }
  const fx=u.x, fy=u.y; if(!(sk.range.k==="se"||sk.teleport||sk.retreat)) u.f=tacDirTo(u.x,u.y,tx,ty);
  const cells=ck.cells.map(p=>p.slice());
  ev.push({t:"cast",id:u.id,sk:sk.id,name:sk.name,x:tx,y:ty,cells,elem:sk.elem,fam:sk.fam,rk:sk.range.k,f:u.f,hostile:tacIsHostile(sk)});
  if(sk.teleport||sk.retreat){ const from=[u.x,u.y]; u.x=tx; u.y=ty; u.f=tacDirTo(from[0],from[1],tx,ty); ev.push({t:"tp",id:u.id,from,to:[tx,ty]}); tacEnterEffects(st,u,[tx,ty],ev,rngv); return; }
  if(sk.placeTrap){ st.traps=st.traps||[]; st.traps.push({x:tx,y:ty,team:u.team}); ev.push({t:"trapset",x:tx,y:ty,id:u.id}); return; }
  if(sk.summon){ const free=ck.free, n=Math.min(sk.summon.n,free.length); for(let i=0;i<n;i++){ const p=free[Math.floor(rngv()*free.length)]; free.splice(free.indexOf(p),1); const nu=tacSummonUnit(st,u,sk.summon.name,p); if(nu) ev.push({t:"summon",id:nu.id,x:p[0],y:p[1],by:u.id}); } return; }
  if(sk.revive){ const k=ck.crystal; k.alive=true; k.crystal=false; k.hp=Math.max(1,Math.round(k.maxHp*sk.revive)); k.status={}; k.buffs=[]; k.rUsed=true; ev.push({t:"revive",id:k.id,hp:k.hp}); tacAddStatus(st,k,"debolezza",1,null,ev,true); return; }
  if(sk.leapTo){ const l=ck.land, from=[u.x,u.y]; u.x=l[0]; u.y=l[1]; u.f=tacDirTo(l[0],l[1],tx,ty); ev.push({t:"leap",id:u.id,from,to:l}); if(tacEnterEffects(st,u,l,ev,rngv)&&!u.alive) return; }
  const fx2=u.x, fy2=u.y, ctx={fx:fx2,fy:fy2,chainFrom:[]}; const hostile=tacIsHostile(sk), tgs=ck.targets.slice();
  /* ordine: dal piu' vicino al lanciatore */
  tgs.sort((a,b)=>(Math.abs(a.x-fx)+Math.abs(a.y-fy))-(Math.abs(b.x-fx)+Math.abs(b.y-fy))||a.id.localeCompare(b.id));
  if(hostile){
    const foesT=tgs.filter(t=>t.team!==u.team), allyT=tgs.filter(t=>t.team===u.team), hitU=[];
    if(sk.pow>0){
      for(const d of foesT){ if(!d.alive) continue; tacHitOne(st,u,sk,d,ev,rngv,ctx); hitU.push(d); }
      tacTerrainElement(st,u,sk,cells,ev);
      if(sk.elem==="fulmine"&&ctx.chainFrom.length) tacChainLightning(st,u,sk,ctx.chainFrom,ev,rngv,hitU);
    } else {
      for(const d of foesT){ if(!d.alive) continue;
        if(sk.status){ const ch=tacStatusChance(st,u,d,sk.status.id,sk.status.chance,false); if(rngv()*100<ch) tacAddStatus(st,d,sk.status.id,sk.status.dur,u.id,ev); }
        if(sk.mark) tacAddStatus(st,d,"marchio",sk.mark.dur,u.id,ev,true);
        if(sk.taunt) tacAddStatus(st,d,"provocato",sk.taunt,u.id,ev,true);
      }
    }
    if(sk.cleanse) allyT.forEach(d=>{ ["bruciatura","veleno","sanguinamento","congelamento","paralisi","cecita","silenzio","paura","prono","rallentato","debolezza","fragilita","immobile","marchio","provocato"].forEach(s=>{ if(d.status[s]) tacRemoveStatus(st,d,s,ev); }); });
  } else {
    for(const d of tgs){ if(!d.alive) continue;
      if(sk.fam==="cura"&&sk.pow>0){ const c2=tacCalcSkill(st,u,sk,d,fx2,fy2); const amt=tacRoll(rngv,{min:c2.min,max:c2.max}); tacHeal(st,d,amt,ev,u); }
      if(sk.buff) tacBuff(st,d,sk,ev);
      if(sk.status) tacAddStatus(st,d,sk.status.id,sk.status.dur,u.id,ev,true);
    }
  }
  u.acts=(u.acts||0)+1;
}
function tacBuff(st,d,sk,ev){
  const b=sk.buff; if(b.shield){ d.shield=Math.max(d.shield,Math.round(d.maxHp*b.shield)); d.shieldDur=b.dur||3; ev.push({t:"buff",id:d.id,name:sk.name,kind:"shield",amt:d.shield}); }
  if(b.def||b.rsd||b.atk){ d.buffs=d.buffs.filter(x=>x.id!==sk.id); d.buffs.push({id:sk.id,name:sk.name,def:b.def||0,rsd:b.rsd||0,atk:b.atk||0,dur:b.dur||3}); ev.push({t:"buff",id:d.id,name:sk.name,kind:(b.def<0||b.atk>0&&!b.def)?"atk":"def"}); }
}
function tacSummonUnit(st,by,name,pos){
  const mt=TAC_MONSTER_TABLE[name]; if(!mt) return null; const SPR={Goblin:"goblin",Skeleton:"skeleton"}, o=tacEnemyOpts({name:name==="Goblin"?"Goblin evocato":"Scheletro evocato",baseName:name,sprite:SPR[name]||"skeleton"},{tier:"Comune",family:name==="Goblin"?"Umanoidi":"Non Morti"},1,1); o.level=Math.max(1,by.level-2); o.summoned=true;
  let n=0; st.units.forEach(x=>{ const m=/^e(\d+)$/.exec(x.id); if(m) n=Math.max(n,+m[1]); }); const nu=tacMakeUnit(o,"e"+(n+1)); nu.x=pos[0]; nu.y=pos[1]; nu.f=by.f; nu.ct=20; nu.summoned=true; st.units.push(nu); return nu;
}

/* ---- inizio / fine attivazione ---- */
function tacStartActivation(st,u,ev){
  st.units.forEach(x=>{ x.rUsed=false; });
  /* finestra di rianimazione: cala a ogni attivazione alleata */
  if(u.team==="a") st.units.forEach(k=>{ if(!k.alive&&k.crystal&&k.team==="a"){ k.koWin--; if(k.koWin<=0){ k.crystal=false; k.gone=true; ev.push({t:"gone",id:k.id}); } } });
  /* terreno temporaneo */
  if(st.tov) Object.keys(st.tov).forEach(k=>{ const o=st.tov[k]; if(o.until!=null&&st.turnNo>=o.until){ const p=k.split(",").map(Number), base=tacCell(tacMapOf(st.mapId),p[0],p[1]); let nc=base.ch; if(o.fx==="fire") nc="g"; delete st.tov[k]; if(nc!==base.ch) st.tov[k]={ch:nc,fx:null}; ev.push({t:"terrain",x:p[0],y:p[1],ch:nc,fx:null}); } });
  u.pm=Math.min(u.maxPm,u.pm+TAC_PM_REGEN); u.pt=Math.min(u.maxPt,u.pt+TAC_PT_REGEN);
  if(u.status.prono){ tacRemoveStatus(st,u,"prono",ev); st.turn.moved=true; st.turn.stood=true; ev.push({t:"standup",id:u.id}); }
  /* provocazione scaduta se chi provoca e' caduto */
  if(u.status.provocato){ const by=tacUnit(st,u.status.provocato.by); if(!by||!by.alive) delete u.status.provocato; }
}
function tacEndActivation(st,u,ev){
  if(!u.alive) return;
  const T=tacTer(st,u.x,u.y);
  if(T&&T.burn&&!T.block) tacSelfDamage(st,u,u.maxHp*T.burn,ev,T.fire?"fuoco":"brace");
  if(u.alive&&u.status.bruciatura) tacSelfDamage(st,u,u.maxHp*TAC_STATUS.bruciatura.dot,ev,"bruciatura");
  if(u.alive&&u.status.veleno) tacSelfDamage(st,u,u.maxHp*TAC_STATUS.veleno.dot,ev,"veleno");
  if(u.alive&&u.status.rigenerazione) tacHeal(st,u,u.maxHp*TAC_STATUS.rigenerazione.hot,ev,u);
  if(!u.alive) return;
  let freed=false;
  Object.keys(u.status).forEach(id=>{ const s=u.status[id]; s.dur--; if(s.dur<=0){ if(TAC_STATUS[id]&&TAC_STATUS[id].stun) { u.immune=TAC_STUN_IMMUNITY+1; } tacRemoveStatus(st,u,id,ev); } });
  if(u.immune>0) u.immune--;
  u.buffs=u.buffs.filter(b=>{ b.dur--; return b.dur>0; });
  if(u.shield>0){ u.shieldDur=(u.shieldDur||1)-1; if(u.shieldDur<=0) u.shield=0; }
  if(u.permRegen&&!u.status.rigenerazione) u.status.rigenerazione={dur:99,by:null};
}

/* ---- movimento (con stati, trappole, ghiaccio) ---- */
/* ---- 1.1.0: anteprima di movimento e profilo di portata (solo calcolo, nessuno stato scritto) ---- */
function tacMoveBudget(st,u){ let mov=tacCanMove(u)?u.mov:0; if(u.team==="a"&&st.laws&&st.laws.indexOf("passo_misurato")>=0) mov=Math.min(mov,3); return mov; }
function tacMovePreview(st,u,area,x,y){
  const k=tacKey(x,y); if(!area||!area.cost||!area.cost.has(k)) return {ok:false,reason:"Cella non raggiungibile"};
  if(x===u.x&&y===u.y) return {ok:false,reason:"Sei già qui"};
  const path=tacPathTo(area,u,x,y); if(!path||!path.length) return {ok:false,reason:"Cella non raggiungibile"};
  const map=tacMapOf(st.mapId), z0=tacCell(map,u.x,u.y).z; let pz=z0, up=0, down=0, px=u.x, py=u.y; const names=[], traps=[];
  path.forEach(c=>{ const cc=tacCell(map,c[0],c[1]), ter=tacTer(st,c[0],c[1]), dz=cc.z-pz; if(dz>0) up=Math.max(up,dz); else if(dz<0) down=Math.max(down,-dz);
    if(ter.cost>1&&ter.name&&names.indexOf(ter.name)<0) names.push(ter.name); if(ter.trap&&!(st.tdone&&st.tdone[c[0]+","+c[1]])) traps.push([c[0],c[1]]); pz=cc.z; px=c[0]; py=c[1]; });
  const budget=tacMoveBudget(st,u), cost=area.cost.get(k), zT=pz;
  return {ok:true,path,steps:path.length,cost,budget,left:Math.max(0,budget-cost),zFrom:z0,zTo:zT,dz:zT-z0,maxUp:up,maxDown:down,terrains:names,traps};
}
function tacMovePreviewText(pv){
  if(!pv||!pv.ok) return pv&&pv.reason||"";
  const q=pv.dz>0?"sali di "+pv.dz+(pv.dz===1?" quota":" quote"):pv.dz<0?"scendi di "+(-pv.dz)+(pv.dz===-1?" quota":" quote"):"stessa quota";
  let s=pv.steps+(pv.steps===1?" passo":" passi")+" · costo "+pv.cost+" su "+pv.budget+" · "+q+" (quota "+pv.zTo+")";
  if(pv.terrains.length) s+=" · "+pv.terrains.join(", ");
  if(pv.traps.length) s+=" · ATTENZIONE: trappola sul percorso";
  return s;
}
function tacRangeProfile(u,sk){
  const r=sk.range||{k:"se"}; if(r.k==="se") return {k:"se",min:0,max:0,v:0,los:null,high:false};
  if(r.k==="mischia"||r.k==="dir") return {k:r.k,min:1,max:1,v:(r.v||2),los:null,high:false};
  const max=tacSkillMaxRange(u,sk), high=!sk.basic&&(r.k==="arco"||r.k==="bersaglio")&&sk.pow>0;
  return {k:r.k,min:r.min,max,v:(r.v||4),los:tacRangeLos(sk),high};
}
function tacRangeText(u,sk){
  const f=tacRangeProfile(u,sk); if(f.k==="se") return "su di te";
  let s=f.k==="mischia"||f.k==="dir"?"adiacente":"portata "+(f.min===f.max?f.max:f.min+"-"+f.max);
  s+=" · dislivello max "+f.v; if(f.high) s+=" · +1 da 2 quote sopra"; if(f.los==="arc") s+=" · tiro ad arco"; else if(f.los==="flat") s+=" · serve linea di tiro";
  return s;
}
function tacMoveArea(st, u){
  const map=tacMapOf(st.mapId), best=new Map(), prev=new Map(), open=[{x:u.x,y:u.y,c:0}];
  best.set(tacKey(u.x,u.y),0);
  const mov=tacMoveBudget(st,u);
  while(open.length){
    let bi=0; for(let i=1;i<open.length;i++) if(open[i].c<open[bi].c) bi=i;
    const cur=open.splice(bi,1)[0];
    if(cur.c>best.get(tacKey(cur.x,cur.y))) continue;
    for(const d of TAC_DIRS){
      const nx=cur.x+d[0], ny=cur.y+d[1], b=tacCell(map,nx,ny); if(!b) continue;
      const bt=tacTer(st,nx,ny); if(bt.block) continue;
      if(tacAiMode&&bt.trap&&!(st.tdone&&st.tdone[nx+","+ny])) continue; /* i nemici aggirano le trappole: il piano resta coerente */
      const oc=tacAt(st,nx,ny); if(oc && oc.team!==u.team) continue;
      const cr=tacCrystalAt(st,nx,ny); if(cr&&cr.team!==u.team) continue;
      const a=map.cells[cur.y][cur.x];
      if(!tacCanStep(a.z,b.z,u.jmp)) continue;
      const c=cur.c+tacStepCost(bt.cost,a.z,b.z); if(c>mov) continue;
      const k=tacKey(nx,ny); if(best.has(k)&&best.get(k)<=c) continue;
      best.set(k,c); prev.set(k,tacKey(cur.x,cur.y)); open.push({x:nx,y:ny,c});
    }
  }
  const stops=new Map(), fear=u.status&&u.status.paura;
  let d0=1e9; if(fear){ st.units.forEach(f=>{ if(f.alive&&f.team!==u.team) d0=Math.min(d0,Math.abs(f.x-u.x)+Math.abs(f.y-u.y)); }); }
  best.forEach((c,k)=>{ const p=k.split(",").map(Number); const o=tacAt(st,p[0],p[1]); if((o&&o!==u)||tacCrystalAt(st,p[0],p[1])) return;
    if(fear&&!(p[0]===u.x&&p[1]===u.y)){ let dm=1e9; st.units.forEach(f=>{ if(f.alive&&f.team!==u.team) dm=Math.min(dm,Math.abs(f.x-p[0])+Math.abs(f.y-p[1])); }); if(dm<d0) return; }
    stops.set(k,c); });
  return {cost:best, prev, stops};
}

/* ---- comandi (reducer) ---- */
function tacRefreshAll(st){ st.units.forEach(u=>tacRefreshSpd(u)); }
function tacBeginTurn(st){
  const ev=[]; let guard=0;
  while(!st.over && guard++<60){
    tacCheckPhases(st,ev); tacCheckEnd(st,ev); if(st.over) break;
    const live=tacAlive(st); if(!live.length) break;
    const a=tacNextActor(live);
    st.active=a.id; st.turnNo++; st.turn={moved:false,acted:false,sx:a.x,sy:a.y,sf:a.f};
    tacRoundTick(st,ev); tacCheckEnd(st,ev); if(st.over){ st.active=null; st.turn=null; break; }
    ev.push({t:"turn",id:a.id,n:st.turnNo});
    tacStartActivation(st,a,ev);
    if(a.status.congelamento||a.cond>0){ const why=a.cond>0?"condanna":"congelamento"; if(a.cond>0) a.cond--; ev.push({t:"skip",id:a.id,why}); a.ct-=100; tacEndActivation(st,a,ev); tacCheckEnd(st,ev); st.active=null; continue; }
    break;
  }
  return ev;
}
function tacBasicSkill(u){            // l'attacco base come abilità (per anteprime uniformi)
  return {id:"attacco",name:"Attacco",fam:u.kind==="magic"?"mag":(u.kind==="ranged"?"dist":"fis"),cost:{},range:{k:u.kind==="melee"?"mischia":(u.kind==="ranged"?"arco":"bersaglio"),min:u.rmin,max:u.rmax+(u.rangeAdd||0),v:u.kind==="melee"?2:(u.kind==="ranged"?5:4)},area:{k:"singolo",r:0},pow:1,elem:u.elem||"fisico",basic:true};
}
function tacDispatch0(st, cmd){
  const ev=[]; if(st.over) return {ok:false,err:"Battaglia finita",events:ev};
  const u=tacUnit(st,st.active);
  if(u&&!u.alive){ st.active=null; st.turn=null; return {ok:true,events:tacBeginTurn(st)}; }   // l'attore è caduto durante il suo turno (contrattacco, stato)
  if(!u) return {ok:false,err:"Nessun attore",events:ev};
  const T=st.turn;
  if(cmd.c==="move"){
    if(T.moved) return {ok:false,err:"Hai già mosso",events:ev};
    if(!tacCanMove(u)) return {ok:false,err:"Non puoi muoverti",events:ev};
    const area=tacMoveArea(st,u), k=tacKey(cmd.x,cmd.y);
    if(!area.stops.has(k)) return {ok:false,err:"Cella non raggiungibile",events:ev};
    if(cmd.x===u.x&&cmd.y===u.y) return {ok:false,err:"Sei già lì",events:ev};
    let path=tacPathTo(area,u,cmd.x,cmd.y);
    /* una trappola sul percorso ferma l'unita' li' */
    for(let i=0;i<path.length;i++){ const p=path[i], t=tacTer(st,p[0],p[1]); if((t.trap&&!(st.tdone&&st.tdone[p[0]+","+p[1]]))||(st.traps||[]).some(q=>q.x===p[0]&&q.y===p[1]&&q.team!==u.team)){ path=path.slice(0,i+1); break; } }
    const from=[u.x,u.y]; let last=path[path.length-1], pre=path.length>1?path[path.length-2]:from;
    u.x=last[0]; u.y=last[1]; u.f=tacDirTo(pre[0],pre[1],last[0],last[1]); T.moved=true;
    ev.push({t:"move",id:u.id,from,path:path.map(p=>p.slice()),f:u.f});
    const rngv=tacRngOf(st);
    if(tacEnterEffects(st,u,last,ev,rngv)) { /* fermato dalla trappola */ }
    else { const tt=tacTer(st,last[0],last[1]);
      if(tt&&tt.slide&&u.alive){ const d=TAC_DIRS[u.f], nx=u.x+d[0], ny=u.y+d[1], map=tacMapOf(st.mapId), a=tacCell(map,u.x,u.y), b=tacCell(map,nx,ny);
        if(b&&tacCellFree(st,nx,ny,u)&&tacCanStep(a.z,b.z,u.jmp)){ const fr=[u.x,u.y]; u.x=nx; u.y=ny; ev.push({t:"push",id:u.id,from:fr,to:[nx,ny],slide:true}); tacEnterEffects(st,u,[nx,ny],ev,rngv); } } }
    if(u.alive&&u.status.sanguinamento) tacSelfDamage(st,u,u.maxHp*TAC_STATUS.sanguinamento.dotOnMove,ev,"sanguinamento");
    if(u.status.rallentato&&0){}
    if(u.alive&&TAC_MON_TRAIL[u.baseName||""]&&path.length){ path.forEach(p=>{ const t=tacTer(st,p[0],p[1]); if(t&&!t.block&&t.id!=="brace"&&t.id!=="acqua_bassa"&&t.id!=="ghiaccio"){ st.tov=st.tov||{}; st.tov[p[0]+","+p[1]]={ch:"b",fx:null,until:st.turnNo+6}; ev.push({t:"terrain",x:p[0],y:p[1],ch:"b",fx:null}); } }); }
    st.rng=rngv.get(); if(!u.alive){ tacCheckEnd(st,ev); }
    return {ok:true,events:ev};
  }
  if(cmd.c==="undo"){
    if(!T.moved||T.acted||T.stood) return {ok:false,err:"Niente da annullare",events:ev};
    if(T.trapped) return {ok:false,err:"Niente da annullare",events:ev};
    ev.push({t:"undo",id:u.id,from:[u.x,u.y],to:[T.sx,T.sy]});
    u.x=T.sx;u.y=T.sy;u.f=T.sf;T.moved=false; return {ok:true,events:ev};
  }
  if(cmd.c==="attack"){
    if(T.acted) return {ok:false,err:"Hai già agito",events:ev};
    const d=tacUnit(st,cmd.target); const c=d&&tacCalc(st,u,d);
    if(!c||!c.ok) return {ok:false,err:(c&&c.reason)||"Bersaglio non valido",events:ev};
    if(cmd.combo&&!(u.combo>0)) return {ok:false,err:"Nessuna carica combo: servono uccisioni",events:ev};
    const r=tacRngOf(st);
    u.f=tacDirTo(u.x,u.y,d.x,d.y);
    T.acted=true; u.acts=(u.acts||0)+1;
    if(u.status.paralisi&&r()*100<TAC_STATUS.paralisi.failAct*100){ st.rng=r.get(); ev.push({t:"fail",id:u.id,why:"paralisi"}); return {ok:true,events:ev}; }
    if(cmd.combo){
      const ci=tacComboInfo(st,u), eu=tacEff(st,u), ratio=Math.max(eu.atk,eu.mat)/Math.max(1,eu.atk), sk1=tacBasicSkill(u), dist1=Math.abs(u.x-d.x)+Math.abs(u.y-d.y);
      let dmg=Math.floor(tacRoll(r,{min:c.min,max:c.max})*ratio*ci.pw*ci.am*(ci.brutal?TAC_COMBO_BRUTAL:1));
      if(d.boss) dmg=Math.min(dmg,Math.ceil(d.maxHp*TAC_COMBO_BOSS_CAP));
      dmg=Math.max(1,dmg); u.combo=0;
      ev.push({t:"attack",id:u.id,target:d.id,hit:true,dmg,crit:ci.brutal,facing:c.facing,f:u.f,kind:u.kind,elem:u.elem,dodged:false,combo:true,am:ci.am,ch:ci.ch,brutal:ci.brutal});
      if(c.aff<0){ const heal=Math.min(d.maxHp-d.hp,Math.floor(dmg*0.5)); d.hp+=heal; }
      else { const sh=Math.min(d.shield,dmg); d.shield-=sh; d.hp=Math.max(0,d.hp-(dmg-sh)); if(d.hp<=0) tacKill(st,d,ev,u); else tacReactPost(st,u,d,sk1,dist1,r,ev); }
      st.rng=r.get(); tacCheckEnd(st,ev); return {ok:true,events:ev};
    }
    const rollHit=r(); const hit=rollHit*100<c.hit; let dmg=0,crit=false,dodged=false; const sk0=tacBasicSkill(u), dist=Math.abs(u.x-d.x)+Math.abs(u.y-d.y);
    if(hit){ const pre=tacReactPre(st,u,d,sk0,r,ev); if(pre.dodged){ dodged=true; } else { dmg=tacRoll(r,{min:c.min,max:c.max}); crit=r()*100<c.crit; if(crit) dmg=Math.floor(dmg*1.5); if(pre.magRed!==1) dmg=Math.floor(dmg*pre.magRed); } }
    const real=hit&&!dodged;
    ev.push({t:"attack",id:u.id,target:d.id,hit:real,dmg,crit,facing:c.facing,f:u.f,kind:u.kind,elem:u.elem,dodged});
    if(real){ const aff=c.aff; if(aff<0){ const heal=Math.min(d.maxHp-d.hp,Math.floor(dmg*0.5)); d.hp+=heal; } else { const sh=Math.min(d.shield,dmg); d.shield-=sh; d.hp=Math.max(0,d.hp-(dmg-sh)); if(d.hp<=0) tacKill(st,d,ev,u); else tacReactPost(st,u,d,sk0,dist,r,ev); } }
    st.rng=r.get(); tacCheckEnd(st,ev); return {ok:true,events:ev};
  }
  if(cmd.c==="skill"){
    if(T.acted) return {ok:false,err:"Hai già agito",events:ev};
    const sk=TAC_SKILL_BY_ID[cmd.id]||TAC_MON_SKILL_BY_ID[cmd.id]; if(!sk||!u.skills||u.skills.indexOf(sk.id)<0) return {ok:false,err:"Abilità non disponibile",events:ev};
    const ck=tacSkillCheck(st,u,sk,cmd.x,cmd.y); if(!ck.ok) return {ok:false,err:ck.reason||"Abilità non valida",events:ev};
    const r=tacRngOf(st); T.acted=true;
    if(u.status.paralisi&&r()*100<TAC_STATUS.paralisi.failAct*100){ const c0=tacSkillCost(u,sk); u.pt-=c0.pt; u.pm-=c0.pm; st.rng=r.get(); ev.push({t:"fail",id:u.id,why:"paralisi"}); return {ok:true,events:ev}; }
    tacExecSkill(st,u,sk,cmd.x,cmd.y,ev,r);
    st.rng=r.get(); tacCheckEnd(st,ev); return {ok:true,events:ev};
  }
  if(cmd.c==="wait"){
    const f=cmd.f==null?u.f:((cmd.f%4)+4)%4; u.f=f;
    const idle=!T.moved&&!T.acted; u.ct-= idle?70:100;
    if(idle){ u.pm=Math.min(u.maxPm,u.pm+TAC_WAIT_PM); u.pt=Math.min(u.maxPt,u.pt+TAC_WAIT_PT); }
    ev.push({t:"wait",id:u.id,f,idle});
    tacEndActivation(st,u,ev); tacCheckEnd(st,ev);
    st.active=null; st.turn=null;
    if(st.over) return {ok:true,events:ev};
    return {ok:true,events:ev.concat(tacBeginTurn(st))};
  }
  return {ok:false,err:"Comando sconosciuto",events:ev};
}

/* ---------- Combo (1.148.5, stile Final Fantasy Tactics) ----------
   Ogni uccisione dà una carica (max 10). L'azione Combo spende tutte le cariche: colpo che non manca mai, calcolato
   sulla caratteristica principale, moltiplicato per gli alleati vicini (distanza <=2): 0=x1, 1=x2, 2=x4, 3+=x8.
   A 10 cariche è un critico brutale x5. Contro i boss un singolo colpo toglie al massimo il 50% dei PF massimi. */
const TAC_COMBO_ALLY_CAP = 8, TAC_COMBO_BRUTAL = 5, TAC_COMBO_BOSS_CAP = 0.5;
function tacComboInfo(st,u){
  const ch=Math.min(10,u.combo||0); let n=0;
  st.units.forEach(o=>{ if(o!==u&&o.alive&&o.team===u.team&&!o.vip&&Math.abs(o.x-u.x)+Math.abs(o.y-u.y)<=2) n++; });
  const am=Math.min(TAC_COMBO_ALLY_CAP,Math.pow(2,n)), brutal=ch>=10, pw=1+0.1*ch;
  return {ch,n,am,brutal,pw,mult:Math.round(pw*am*(brutal?TAC_COMBO_BRUTAL:1)*10)/10};
}
function tacDispatch(st, cmd){
  if(st.deploying) return {ok:false,err:"Schieramento in corso",events:[]};
  const u=tacUnit(st,st.active); let viol=null, targets=[], sk=null;
  if(u&&u.alive&&u.team==="a"&&st.laws&&st.laws.length&&!st.over){
    if(cmd.c==="attack"){ const d=tacUnit(st,cmd.target); if(d){ sk=tacBasicSkill(u); targets=[d]; } }
    else if(cmd.c==="skill"){ sk=TAC_SKILL_BY_ID[cmd.id]||TAC_MON_SKILL_BY_ID[cmd.id]; if(sk){ const ck=tacSkillCheck(st,u,sk,cmd.x,cmd.y); targets=ck.ok?ck.targets:[]; if(!ck.ok) sk=null; } }
    else if(cmd.c==="potion") sk={potion:true,fam:"supp",pow:0,elem:"fisico"};
    if(sk) viol=tacLawCheckAct(st,u,sk,targets);
    if(viol&&st.aiGuard) return {ok:false,err:"Legge dei Custodi",events:[]};
  }
  if(cmd.c==="potion"){
    const T=st.turn; if(!u||!u.alive) return {ok:false,err:"Nessun attore",events:[]};
    if(st.over||!T) return {ok:false,err:"Battaglia finita",events:[]}; if(T.acted) return {ok:false,err:"Hai già agito",events:[]};
    if(u.team!=="a"||!(st.potions>0)) return {ok:false,err:"Nessuna pozione",events:[]}; if(u.hp>=u.maxHp) return {ok:false,err:"PF già al massimo",events:[]};
    const ev=[]; T.acted=true; st.potions--; st.potUsed=(st.potUsed||0)+1; u.acts=(u.acts||0)+1; ev.push({t:"potion",id:u.id}); tacHeal(st,u,u.maxHp*0.35,ev,u);
    if(viol) tacPenalize(st,u,viol,ev); return {ok:true,events:ev};
  }
  const r=tacDispatch0(st,cmd);
  if(r.ok){
    if(sk&&u&&u.team==="a"&&(cmd.c==="attack"||cmd.c==="skill")){ tacNoteDuel(st,u,sk,targets); if(viol) tacPenalize(st,u,viol,r.events); }
    tacCheckPhases(st,r.events); tacCheckEnd(st,r.events);
  }
  return r;
}
/* ---------- calcoli unificati attacco base / abilita' (usati dall'IA) ---------- */
function tacActCheck(st,u,act,tx,ty,fx,fy){
  if(act.basic){ const d=tacAt(st,tx,ty); if(!d) return {ok:false}; const i=tacAttackInfo(st,u,d,fx,fy); return i.ok?{ok:true,targets:[d],cells:[[tx,ty]]}:{ok:false,reason:i.reason}; }
  return tacSkillCheck(st,u,act,tx,ty,fx,fy);
}
const TAC_PROFILES={
  aggressivo:{D:1.35,U:0.60,C:0.80,P:0.80,R:0.65},
  cacciatore:{D:1.10,U:0.80,C:1.15,P:1.30,R:0.85},
  difensivo: {D:0.70,U:1.30,C:0.90,P:1.40,R:1.50},
  supporto:  {D:0.50,U:1.70,C:1.20,P:1.00,R:1.15},
  boss:      {D:1.30,U:1.10,C:1.20,P:1.10,R:0.75}
};
const TAC_CTRL_VALUE={immobile:35,congelamento:45,paralisi:30,prono:20,paura:20,rallentato:12,fragilita:20,cecita:15,silenzio:25,debolezza:15,bruciatura:12,veleno:12,marchio:20,provocato:10};
const TAC_PROFILE_BY_JOB=Object.assign({guerriero:"difensivo",mago:"cacciatore",ladro:"cacciatore",chierico:"supporto",ranger:"cacciatore",barbaro:"aggressivo"},TAC_PROFILE_ADV);
function tacHash(a,b,c){ let h=Math.imul((a|0)^0x9E3779B9,0x85EBCA6B)^Math.imul((b|0)+0x27D4EB2F,0xC2B2AE35)^Math.imul((c|0)+0x165667B1,0x27D4EB2F); h^=h>>>15; h=Math.imul(h,0x2C1B3C6D); h^=h>>>12; return h>>>0; }
function tacIdNum(id){ let n=0; for(let i=0;i<id.length;i++) n=(n*31+id.charCodeAt(i))|0; return n; }
function tacAiActs(st,u){
  const acts=[]; if(!(u.team==="a"&&tacLawsFor(st,u,tacBasicSkill(u)))) acts.push(tacBasicSkill(u));
  (u.skills||[]).forEach(id=>{ const sk=TAC_SKILL_BY_ID[id]||TAC_MON_SKILL_BY_ID[id]; if(!sk) return; if(sk.teleport||sk.retreat||sk.placeTrap) return; if(tacSkillUsable(st,u,sk)) return; if(u.team==="a"&&tacLawsFor(st,u,sk)) return; acts.push(sk); });
  return acts;
}
function tacAiTargets(st,u,act,px,py,foes,allies){
  const out=[], seen=new Set(), push=(x,y)=>{ const k=x+","+y; if(!seen.has(k)){ seen.add(k); out.push([x,y]); } };
  const R=act.basic?(act.range.max+(u.rangeAdd||0)+1):tacSkillMaxRange(u,act)+2, r=act.range, hostile=act.basic||tacIsHostile(act), map=tacMapOf(st.mapId);
  const near=(x,y)=>Math.abs(x-px)+Math.abs(y-py)<=R;
  if(r.k==="se"){ push(px,py); return out; }
  if(act.summon){ push(px,py); return out; }
  if(act.revive){ st.units.forEach(k=>{ if(!k.alive&&k.crystal&&k.team===u.team&&k.koWin>0&&near(k.x,k.y)) push(k.x,k.y); }); return out; }
  if(r.k==="dir"){ TAC_DIRS.forEach(d=>push(px+d[0],py+d[1])); return out; }
  if(r.k==="linea"){ TAC_DIRS.forEach(d=>{ for(let i=r.min;i<=r.max;i++) push(px+d[0]*i,py+d[1]*i); }); return out; }
  const me={x:px,y:py}, lst=hostile?(act.cleanse?foes.concat(allies,[me]):foes):allies.concat([me]);
  lst.forEach(t=>{ if(near(t.x,t.y)) push(t.x,t.y); });
  if(hostile&&act.area&&act.area.r>=1&&act.area.k!=="linea"){ foes.forEach(t=>{ if(near(t.x,t.y)) TAC_DIRS.forEach(d=>{ const x=t.x+d[0],y=t.y+d[1]; if(tacCell(map,x,y)&&near(x,y)) push(x,y); }); }); }
  return out;
}
let tacAiMode=false;
function tacAiPlan(st, uid){
  tacEffMemo=new Map(); tacAiMode=true; try{ return tacAiPlan0(st,uid); } finally { tacEffMemo=null; tacAiMode=false; }
}
function tacAiPlan0(st, uid){
  const u=tacUnit(st,uid), map=tacMapOf(st.mapId), T=st.turn||{moved:false,acted:false};
  const base=TAC_PROFILES[u.profile]||TAC_PROFILES.aggressivo, P=Object.assign({},base);
  if(u.boss||u.profile==="boss"){ const f=u.hp/u.maxHp; if(f<=0.6) P.C*=1.3; if(f<=0.3){ P.R*=0.5; P.D*=1.15; } }
  const foes=tacAlive(st,u.team==="a"?"e":"a"), allies=tacAlive(st,u.team).filter(x=>x!==u);
  const rn=tacRng(tacHash(st.seed,st.turnNo,tacIdNum(u.id)));
  const area=tacMoveArea(st,u), canMove=!T.moved&&tacCanMove(u);
  let taunter=null; if(u.status.provocato){ const b=tacUnit(st,u.status.provocato.by); if(b&&b.alive) taunter=b; }
  const hp0=Math.max(1,u.hp+u.shield);
  /* rischio atteso: danno stimato che i nemici possono infliggere a chi sta in (x,y) */
  const thr=foes.filter(f=>!f.status.congelamento&&!f.status.paralisi).map(f=>{ const e=tacEff(st,f), mg=f.kind==="magic", raw=(mg?e.mat:e.atk), dfv=(mg?u.rsd:u.def); return {f,est:Math.max(raw*0.15,raw-dfv)*0.85,reach:(f.status.immobile?0:f.mov)+f.rmax+(f.rangeAdd||0),rmax:f.rmax+(f.rangeAdd||0),ranged:f.kind!=="melee"}; });
  const riskCache=new Map();
  const riskAt=(x,y)=>{ const k=x+","+y; if(riskCache.has(k)) return riskCache.get(k); let E=0; const cov=tacTer(st,x,y).cover==="light";
    for(const t of thr){ const dd=Math.abs(t.f.x-x)+Math.abs(t.f.y-y); if(dd>t.reach) continue; let A=dd<=t.rmax?1:0.5; if(cov&&t.ranged) A*=0.65; E+=t.est*A; }
    const r=Math.min(100,E/hp0*100); riskCache.set(k,r); return r; };
  const acts=tacAiActs(st,u);
  const kiter=u.kind==="ranged"||(u.profile==="cacciatore"&&u.rmax>=3);
  const ideal=Math.max(u.rmin,u.rmax-1);
  const own=tacKey(u.x,u.y);
  let stops=canMove?Array.from(area.stops.keys()):[own];
  /* potatura deterministica delle celle: le piu' utili per distanza dal nemico piu' vicino */
  const reachMax=acts.reduce((m,a)=>Math.max(m,a.basic?a.range.max+(u.rangeAdd||0):tacSkillMaxRange(u,a)+(a.range.k==="se"?1:0)),1)+1+(u.kind==="melee"?0:0);
  if(stops.length>16){ const sc=k=>{ const p=k.split(",").map(Number); let dm=99; foes.forEach(f=>{ dm=Math.min(dm,Math.abs(f.x-p[0])+Math.abs(f.y-p[1])); }); return Math.abs(dm-(kiter?ideal:1))*10+area.stops.get(k)*0.1+(k===own?-5:0); };
    stops=stops.map(k=>[sc(k),k]).sort((a,b)=>a[0]-b[0]||(a[1]<b[1]?-1:1)).slice(0,16).map(x=>x[1]); if(stops.indexOf(own)<0&&canMove) stops.push(own); }
  const cmdOf=(act,tx,ty)=>act.basic?{c:"attack",target:tacAt(st,tx,ty).id}:{c:"skill",id:act.id,x:tx,y:ty};
  const quick=(x,y)=>{ let dm=99; foes.forEach(f=>{ dm=Math.min(dm,Math.abs(f.x-x)+Math.abs(f.y-y)); }); return dm; };
  /* valutazione di una (azione, bersaglio) da (px,py) */
  function evalAct(act,px,py,tx,ty,ck){
    let D=0,Uu=0,Cc=0,face=null,hh=false;
    const hostile=act.basic||tacIsHostile(act); const hits=(act.hits||1);
    for(const t of ck.targets||[]){
      const isFoe=t.team!==u.team;
      if(isFoe&&(hostile||act.cleanse&&act.pow>0)){
        if(taunter&&t!==taunter&&hostile) { D-=15; continue; }
        if(act.pow>0||act.basic){
          const c=act.basic?tacCalc(st,u,t,px,py):tacCalcSkill(st,u,act,t,px,py); if(!c.ok) continue;
          const exp=c.hit/100*(c.min+c.max)/2*hits; let d=Math.min(100,exp/Math.max(1,t.hp+t.shield)*100); if(c.lethal) d+=35; else if(c.mayKill) d+=15; if(c.aff<=0) d-=30*(c.aff===0?1:1.5);
          /* valore del bersaglio per il cacciatore: fragili e feriti */
          if(u.profile==="cacciatore"){ const sq=(t.job==="mago"||t.job==="chierico"||t.job==="e_mago"||t.kind!=="melee")?18:0; d+=(sq+25*(1-t.hp/t.maxHp))*1.4*0.5; }
          if(t.status.marchio) d+=8; if(taunter&&t===taunter) d+=10;
          D+=d; if(!face){ face=c.facing; hh=!!c.hh.hit; } else if(c.facing==="retro") face="retro";
          if(c.statusId&&act.status&&hostile) Cc+=(c.statusChance/100)*(TAC_CTRL_VALUE[c.statusId]||10)*(t.status[c.statusId]?0.2:1);
        } else {
          const c=tacCalcSkill(st,u,act,t,px,py);
          if(act.status){ Cc+=(c.statusChance/100)*(TAC_CTRL_VALUE[act.status.id]||10)*(t.status[act.status.id]?0.2:1); }
          if(act.mark) Cc+=(t.status.marchio?2:TAC_CTRL_VALUE.marchio); if(act.taunt) Cc+=(t.status.provocato?0:15+(u.profile==="difensivo"?10:0));
          if(act.buffFoes) Cc+=5;
          if(!face){ face="fronte"; }
        }
      } else if(!isFoe){
        const hpf=t.hp/t.maxHp;
        if(act.fam==="cura"&&act.pow>0){ const c=tacCalcSkill(st,u,act,t,px,py); const need=t.maxHp-t.hp; if(need>0){ const base=hpf<0.3?45:hpf<0.5?25:hpf<0.75?10:2; Uu+=base*Math.min(1,((c.min+c.max)/2)/Math.max(1,need)*1.2); } }
        if(act.buff){ const has=t.buffs.some(b=>b.id===act.id)||(act.buff.shield&&t.shield>0); if(!has){ let v=act.buff.shield?(hpf<0.7?22:12):15; if(t.kind==="melee"&&(act.buff.atk>0||act.buff.def>0)) v+=5; if(t===u&&act.buff.atk>0&&act.buff.def<0&&hpf<0.5) v-=20; Uu+=v; } }
        if(act.status&&TAC_STATUS[act.status.id]&&TAC_STATUS[act.status.id].good&&!t.status[act.status.id]) Uu+=14;
        if(act.cleanse){ let n=0; Object.keys(t.status).forEach(s=>{ if(tacIsHostileStatus(s)) n+=(TAC_STATUS[s]&&TAC_STATUS[s].stun)?35:8; }); Uu+=n; }
      }
    }
    if(act.revive) Uu+=60; if(act.summon) Uu+=45;
    return {D:Math.min(140,D),U:Math.min(100,Uu),C:Math.min(100,Cc),face,hh};
  }
  function posScore(x,y,face,hh,tgtDist){
    let p=0; if(face==="retro") p+=25; else if(face==="fianco") p+=15; if(hh) p+=10;
    const cell=tacTer(st,x,y); if(cell.cover==="light") p+=10; if(cell.id==="brace"||cell.fire) p-=12;
    if(allies.length){ let dm=99; allies.forEach(a=>{ dm=Math.min(dm,Math.abs(a.x-x)+Math.abs(a.y-y)); }); if(dm>4) p-=20; else if(u.profile==="difensivo"&&dm<=2) p+=10; }
    if(kiter&&tgtDist!=null){ p+=Math.max(0,20-Math.abs(tgtDist-ideal)*8); if(quick(x,y)<=1) p-=15; }
    if(u.profile==="supporto"){ let dn=99; foes.forEach(f=>{ dn=Math.min(dn,Math.abs(f.x-x)+Math.abs(f.y-y)); }); let da=99; allies.forEach(a=>{ da=Math.min(da,Math.abs(a.x-x)+Math.abs(a.y-y)); }); if(allies.length&&dn>da) p+=12; }
    return p;
  }
  const total=(c,pos,R)=>0.40*c.D*P.D+0.25*c.U*P.U+0.15*c.C*P.C+0.20*pos*P.P-R*P.R;
  let best=null;
  const consider=(sc,plan)=>{ sc+=(rn()-0.5)*10; if(!best||sc>best.sc) best={sc,plan}; };
  /* A) muovi e agisci (o agisci senza muoverti) */
  if(!T.acted){
    for(const k of stops){ const p=k.split(",").map(Number), px=p[0], py=p[1], R=riskAt(px,py), qd=quick(px,py);
      for(const act of acts){
        if(act.basic&&false) continue;
        const tl=tacAiTargets(st,u,act,px,py,foes,allies);
        for(const t of tl){ const ck=tacActCheck(st,u,act,t[0],t[1],px,py); if(!ck.ok) continue;
          const c=evalAct(act,px,py,t[0],t[1],ck); if(c.D+c.U+c.C<=0&&!act.summon) continue;
          const pos=posScore(px,py,c.face,c.hh,Math.abs(px-t[0])+Math.abs(py-t[1]));
          const plan=[]; if(k!==own) plan.push({c:"move",x:px,y:py}); plan.push(cmdOf(act,t[0],t[1]));
          consider(total(c,pos,R)-area.stops.get(k)*0.3,plan); }
      }
    }
    /* B) kiting: agisci da dove stai, poi ritirati nella cella piu' sicura */
    if(kiter&&canMove&&stops.length>1){
      for(const act of acts){ const tl=tacAiTargets(st,u,act,u.x,u.y,foes,allies);
        for(const t of tl){ const ck=tacActCheck(st,u,act,t[0],t[1],u.x,u.y); if(!ck.ok) continue; const c=evalAct(act,u.x,u.y,t[0],t[1],ck); if(c.D<=0) continue; if(c.D>=100) continue;
          let rb=null; for(const k of stops){ if(k===own) continue; const p=k.split(",").map(Number); const R=riskAt(p[0],p[1]); const td=Math.abs(p[0]-t[0])+Math.abs(p[1]-t[1]); const rs=posScore(p[0],p[1],null,false,td)-R*0.5; if(!rb||rs>rb.rs) rb={rs,x:p[0],y:p[1],R,pos:posScore(p[0],p[1],c.face,c.hh,td),k}; }
          if(!rb||riskAt(u.x,u.y)-rb.R<8) continue;
          consider(total(c,rb.pos,rb.R)-area.stops.get(rb.k)*0.3,[cmdOf(act,t[0],t[1]),{c:"move",x:rb.x,y:rb.y}]); } }
    }
  }
  if(best) return best.plan;
  /* nessuna azione utile: avvicinati (o tieni la posizione) secondo il profilo */
  const cmds=[]; if(!canMove) return cmds;
  let goal=null;
  if(u.profile==="supporto"&&allies.length){ let w=allies[0]; allies.forEach(a=>{ if(a.hp/a.maxHp<w.hp/w.maxHp) w=a; }); goal=w; }
  else if(taunter) goal=taunter;
  if(u.profile==="difensivo"&&!goal){ const nf=foes.reduce((m,f)=>Math.min(m,Math.abs(f.x-u.x)+Math.abs(f.y-u.y)),99); if(nf>6&&st.turnNo<24) return cmds; }
  let tgt=null,td=1e9; for(const f of (goal?[goal]:foes)){ const dm=tacDistMap(st,u,f.x,f.y); const dd=dm.get(own); if(dd!=null&&dd<td){td=dd;tgt={f,dm};} }
  if(tgt){ let bk=null,bv=1e9; const keep=kiter&&!goal?ideal:0; area.stops.forEach((cost,k)=>{ let v=tgt.dm.get(k); if(v==null) return; if(keep) v=Math.abs(v-keep)*2+riskAt(...k.split(",").map(Number))*0.05; if(v<bv){bv=v;bk=k;} });
    if(bk&&bk!==own){ const p=bk.split(",").map(Number); cmds.push({c:"move",x:p[0],y:p[1]}); } }
  return cmds;
}
function tacDistMap(st, u, tx, ty){          // costo di cammino da (tx,ty) verso ogni cella, ignorando unita' e limiti di movimento
  const map=tacMapOf(st.mapId), best=new Map(); best.set(tacKey(tx,ty),0); const open=[{x:tx,y:ty,c:0}];
  while(open.length){
    let bi=0; for(let i=1;i<open.length;i++) if(open[i].c<open[bi].c) bi=i;
    const cur=open.splice(bi,1)[0]; if(cur.c>best.get(tacKey(cur.x,cur.y))) continue;
    for(const d of TAC_DIRS){ const nx=cur.x+d[0], ny=cur.y+d[1], b=tacCell(map,nx,ny); if(!b) continue; const bt=tacTer(st,nx,ny); if(bt.block) continue;
      const c=cur.c+bt.cost; const k=tacKey(nx,ny); if(best.has(k)&&best.get(k)<=c) continue; best.set(k,c); open.push({x:nx,y:ny,c}); }
  }
  return best;
}
function tacRunAiTurn(st){                    // esegue un intero turno dell'IA: restituisce tutti gli eventi
  const u=tacUnit(st,st.active), out=[]; if(!u||st.over) return out;
  st.aiGuard=(u.team==="a");
  for(let rep=0;rep<3;rep++){
    const plan=tacAiPlan(st,u.id); let failed=false;
    for(const c of plan){ const r=tacDispatch(st,c); if(r.ok) out.push(...r.events); else { failed=true; break; } if(st.over) return out; if(!tacUnit(st,u.id)||tacUnit(st,u.id)!==u||!u.alive||st.active!==u.id) break; }
    if(!failed||!u.alive||st.active!==u.id) break;      // piano interrotto (trappola, ghiaccio, reazione): si ripianifica dallo stato reale
  }
  if(!u.alive||st.active!==u.id){ st.aiGuard=false; if(!u.alive&&st.active===u.id){ const r0=tacDispatch(st,{c:"wait"}); out.push(...r0.events); } return out; }
  const foes=tacAlive(st,u.team==="a"?"e":"a"); let f=u.f;
  if(foes.length){ let b=foes[0],bd=1e9; foes.forEach(o=>{const dd=Math.abs(o.x-u.x)+Math.abs(o.y-u.y); if(dd<bd){bd=dd;b=o;}}); f=tacDirTo(u.x,u.y,b.x,b.y); }
  st.aiGuard=false; const r=tacDispatch(st,{c:"wait",f}); out.push(...r.events); return out;
}

/* porta una battaglia salvata dal 1.145.0 (v1) al formato corrente (v2): campi mancanti con valori neutri, abilita' dal mestiere */
function tacPatchBattle12(st){
  if(!st||st.v>=2) return false;
  st.v=2; st.tov=st.tov||{}; st.traps=st.traps||[]; st.tdone=st.tdone||{};
  st.units.forEach(u=>{
    if(u.spd0==null) u.spd0=u.spd;
    if(u.maxPm==null){ u.maxPm=12; u.pm=12; } if(u.maxPt==null){ u.maxPt=TAC_PT_MAX; u.pt=TAC_PT_MAX; }
    u.status=u.status||{}; u.buffs=u.buffs||[]; u.shield=u.shield||0; u.shieldDur=u.shieldDur||0; u.immune=u.immune||0; u.rUsed=!!u.rUsed; u.crystal=!!u.crystal; u.koWin=u.koWin||0; u.acts=u.acts||0; u.used=u.used||null;
    u.wk=u.wk||[]; u.kills=u.kills||0; u.summoned=!!u.summoned; u.member=u.member||null; u.furia=!!u.furia; u.permRegen=!!u.permRegen; u.rangeAdd=u.rangeAdd||0; u.baseName=u.baseName||u.name;
    if(!u.skills){
      if(u.ally){ const lo=tacLoadoutOf(null,u.klass||(TAC_JOBS[u.job]&&TAC_JOBS[u.job].from)||"Fighter",u.level); u.skills=lo.skills; u.rea=lo.rea; u.pas=lo.pas; u.profile=TAC_PROFILE_BY_JOB[u.job]||"aggressivo"; }
      else { u.skills=(TAC_MON_SKILLS_OF[u.baseName]||(u.boss?["frantumaossa_o","grido_guerra"]:["randellata"])).slice(); u.rea=null; u.pas=[]; u.profile=u.boss?"boss":(TAC_MON_PROFILE[u.baseName]||"aggressivo"); }
    }
  });
  return true;
}
function tacPatchBattle(st){
  if(!st) return false; let ch=tacPatchBattle12(st);
  if(st.v<3){ st.v=3; st.obj=st.obj||{k:"annienta"}; st.laws=st.laws||[]; st.deploying=false; st.round=st.round||0; st.rcAcc=st.rcAcc||0; st.hold=0; st.ammTot=0; st.condanne=0; st.lawViol={}; st.duel={}; st.potions=st.potions||0; st.reinf=st.reinf||[];
    st.units.forEach(u=>{ if(u.vip==null) u.vip=false; if(u.bossId==null) u.bossId=null; u.bossObj=!!u.bossObj; u.phase=u.phase||0; u.amm=u.amm||0; u.cond=u.cond||0; u.fled=!!u.fled; }); ch=true; }
  return ch;
}
function tacStart(st){ return tacBeginTurn(st); }
function tacSimulate(st, maxTurns){
  tacStart(st); let n=0;
  while(!st.over && n++<(maxTurns||600)) tacRunAiTurn(st);
  return st.over||"timeout";
}
function tacMapCheck3(id){                      // verifiche strutturali di una mappa (usate dai test)
  const M=TAC_MAPS[id], map=tacMapOf(id), errs=[];
  if(M.z.length!==M.h||M.t.length!==M.h) errs.push("righe");
  M.z.forEach((r,i)=>{ if(r.length!==M.w||M.t[i].length!==M.w) errs.push("colonne riga "+i); });
  const seen={}; [].concat(M.a,M.e).forEach(p=>{ const c=tacCell(map,p[0],p[1]); const k=p.join(","); if(!c||c.terrain.block) errs.push("spawn bloccato "+k); if(seen[k]) errs.push("spawn doppio "+k); seen[k]=1; });
  const st={mapId:id,units:[]}, u={x:M.a[0][0],y:M.a[0][1],mov:99,jmp:2,team:"a",status:{}}; const area=tacMoveArea(st,u);
  M.e.forEach(p=>{ if(!area.cost.has(tacKey(p[0],p[1]))) errs.push("nemico irraggiungibile "+p.join(",")); });
  return errs;
}

function tacMapCheck(id){
  const errs=tacMapCheck3(id), M=TAC_MAPS[id], map=tacMapOf(id); if(!M.d||M.d.length<8) errs.push("zona di schieramento troppo piccola");
  const st={mapId:id,units:[]}, d0=(M.d||M.a)[0], u={x:d0[0],y:d0[1],mov:99,jmp:2,team:"a",status:{}}, area=tacMoveArea(st,u), seen={};
  (M.d||[]).forEach(p=>{ const c=tacCell(map,p[0],p[1]); const k=p.join(","); if(!c||c.terrain.block) errs.push("schieramento bloccato "+k); else if(!area.cost.has(k)) errs.push("schieramento isolato "+k); if(seen[k]) errs.push("schieramento doppio "+k); seen[k]=1; });
  M.e.forEach(p=>{ if(seen[p[0]+","+p[1]]) errs.push("nemico su schieramento "+p.join(",")); });
  (M.a||[]).forEach(p=>{ if(!(M.d||[]).some(q=>q[0]===p[0]&&q[1]===p[1])) errs.push("allineamento iniziale fuori zona "+p.join(",")); });
  const o=M.obj||{k:"annienta"}; tacObjCells(o).concat(o.vip?[o.vip]:[]).forEach(p=>{ const c=tacCell(map,p[0],p[1]); const k=p.join(","); if(!c||c.terrain.block) errs.push("obiettivo bloccato "+k); else if(!area.cost.has(k)) errs.push("obiettivo irraggiungibile "+k); });
  if(o.k==="boss"&&!M.e.some(e=>/boss:/.test(e[2]))) errs.push("manca il boss");
  if(M.law&&!TAC_LAWS[M.law]) errs.push("legge sconosciuta "+M.law);
  return errs;
}
/* ===== Tappa 3 «Padronanza» (1.147.0): PA, oggetti che insegnano, slot per livello, maestria dei mestieri ===== */
const TAC_PV = 3;                                   // versione dei dati di padronanza dentro hero.tac (tac.v resta 1)
const TAC_SLOT_LV = {act:[1], rea:[1], pas:[1,1,1,1,10,20,30,40]};   /* 1.148.4: 6 azioni subito, fino a 10; 4 passive, fino a 8 */
function tacSlotMax(kind,lvl){ if(kind==="act") return 999; let n=0; (TAC_SLOT_LV[kind]||[]).forEach(x=>{ if((lvl||1)>=x) n++; }); return n; }
function tacSlotNextLv(kind,lvl){ if(kind==="act") return 0; const a=TAC_SLOT_LV[kind]||[]; for(let i=0;i<a.length;i++) if((lvl||1)<a[i]) return a[i]; return 0; }
const TAC_AP_TIER = [60,65,75,85,100,125,155];       // PA per padroneggiare l'abilità di un oggetto, per grado (0-6)
const TAC_RARITY_NAME = ["Comune","Comune","Non comune","Non comune","Raro","Epico","Leggendario"];
const TAC_JOB_RATE = 0.5;                           // l'apprendimento dal solo mestiere corrente è la metà
const TAC_STONE_AP = 50;
function tacApNeed(ab){ return ab&&ab.ap?ab.ap:60; }
function tacBattlePa(o){                            // PA di una battaglia per un'unità: {enemies,kills,boss,elite,acted}
  const base=8+3*Math.min(8,o.enemies||3)+(o.boss?20:0)+(o.elite?8:0)+2*Math.min(4,o.kills||0);
  return Math.max(1,Math.round(base*(o.acted?1:0.5)*(o.mul==null?1:o.mul)));
}
function tacDiffMul(foeLv, allyLv){                 // anti-farm: scontri molto sotto il livello della squadra danno pochi PA
  const r=(foeLv||1)/Math.max(1,allyLv||1); return r<0.5?0.25:r<0.75?0.6:r>1.25?1.25:1;
}
/* arma: tipo dedotto dal nome (per i requisiti d'arma) */
function tacWeaponKind(it){
  if(!it) return ""; if(it.tk) return it.tk; const n=(it.name||"").toLowerCase();
  if(/\barco\b|\barchi|balestra|cacciat/.test(n)) return "arco"; if(/bastone|verga|scettro/.test(n)) return "bastone";
  if(/pugnale|daga|stiletto/.test(n)) return "pugnale"; if(/ascia|scure|mietitrice/.test(n)) return "ascia"; if(/martello|maglio/.test(n)) return "martello";
  if(/lancia|glaivia|picca/.test(n)) return "lancia"; if(/mazza|clava/.test(n)) return "mazza"; if(/spada|lama|zannadrago|sciabola|stocco/.test(n)) return "spada"; return "";
}
const TAC_POOL = {
  weapon:["fendente","affondo","pugnalata","taglio_preciso","frantumaossa","freccia_precisa","spezzaguardia","veleno_lama","raffica","balzo_brutale","colpo_scudo","carica","doppia_lama","sgambetto","colpo_furioso","tiro_gamba","freccia_veleno","colpo_decisivo","colpo_mortale","tiro_perfetto"],
  armor:["scudo_acciaio","provocazione","scudo_sacro","barriera","disciplina","sangue_selvaggio","contrattacco","scudo_magico","ordine_tattico","tempra","muro_scudi","egida","pelle_orso","pelle_dura","aura_protettiva"],
  helm:["dardo_arcano","fiamma","gelo","benedizione","luce_curativa","concentrazione","fede","marchio","occhio_cacciatore","palla_fuoco","catena_fulmini","silenzio_arcano","accecare","cura_maggiore","martello_sacro","anatema","mente_lucida","studioso","occhio_acuto"],
  gloves:["pugnalata","ira","scossa","trappola","raffica","opportunista","taglio_preciso","luce_purificatrice","frantumaossa","ciclone","scure_rotante","colpi_mirati","maestria_armi","urlo_lacerante","pioggia_frecce","rete","bomba_fumo"],
  boots:["passo_ombra","ritirata","balzo_brutale","schivata","mira_reattiva","trappola","ruggito","terremoto","carica_selvaggia","passo_leggero","passo_silvano","parata","riflessi_felini","salto_indietro","passo_etereo"],
  accessory:["contrattacco","scudo_magico","schivata","intercessione","mira_reattiva","furia_reattiva","disciplina","concentrazione","opportunista","fede","occhio_cacciatore","sangue_selvaggio","rinascita","freccia_esplosiva","luce_purificatrice","preghiera_gruppo","giudizio_divino","meteora","furia_cieca","mani_gentili","ira_interiore","controffensiva","rappresaglia","tiro_risposta","contrincantesimo","parata_sacra","tempra"]
};
function tacHashStr(s){ let h=2166136261>>>0; for(let i=0;i<s.length;i++){ h^=s.charCodeAt(i); h=Math.imul(h,16777619)>>>0; } return h>>>0; }
/* abilità insegnate da un oggetto: campo teaches se presente, altrimenti dedotte da slot e grado (tabella deterministica, nessun dato nuovo nel salvataggio) */
function tacTeachesOf(it){
  if(!it||typeof it!=="object") return [];
  const tier=Math.max(0,Math.min(6,it.tier|0));
  if(it.teaches&&it.teaches.length){ const out=[]; it.teaches.forEach(x=>{ const id=typeof x==="string"?x:x&&x.id; if(id&&tacAbility(id)) out.push({id,ap:(x&&x.ap)||TAC_AP_TIER[tier]}); }); return out.slice(0,2); }
  const pool=TAC_POOL[it.slot]; if(!pool||it.kind==="relic"||it.slot==="relic") return [];
  const okp=pool.filter(id=>{ const a=tacAbility(id), need=tacApNeed(a); return tier>=(need>=100?3:need>=60?1:0); }); if(!okp.length) return [];
  const h=tacHashStr((it.name||"")+"|"+it.slot+"|"+tier), out=[{id:okp[h%okp.length],ap:TAC_AP_TIER[tier]}];
  if(tier>=3&&okp.length>1){ const id2=okp[(h>>>7)%okp.length]; if(id2!==out[0].id) out.push({id:id2,ap:TAC_AP_TIER[tier]}); }
  return out;
}
function tacEquippedItems(ch, inv){                 // ch.equipment (eroe) oppure ch.eq (recluta): id di oggetti dell'inventario
  const m=ch&&(ch.equipment||ch.eq); if(!m||!inv) return []; const out=[];
  ["weapon","armor","helm","gloves","boots","accessory"].forEach(s=>{ const id=m[s]; if(!id) return; const it=inv.find(i=>i&&i.id===id); if(it) out.push(it); });
  return out;
}
function tacWkOf(items){ const o=[]; (items||[]).forEach(it=>{ if(it.slot==="weapon"){ const k=tacWeaponKind(it); if(k&&o.indexOf(k)<0) o.push(k); } }); return o; }
/* cosa si sta imparando: [{id,need,rate,src:"oggetto"|"mestiere",from:nome}] */
function tacLearning(tac, items, job){
  const mastered=new Set(tac.mastered), map={};
  (items||[]).forEach(it=>{ tacTeachesOf(it).forEach(t=>{ if(mastered.has(t.id)) return; const c=map[t.id]; if(!c||t.ap<c.need){ map[t.id]={id:t.id,need:t.ap,rate:1,src:"oggetto",from:it.name}; } }); });
  const order=tacJobSkills(job).map(s=>s.id).concat(TAC_REACTIONS.filter(r=>r.job===job).map(r=>r.id),TAC_PASSIVES.filter(p=>p.job===job&&!p.sub).map(p=>p.id));
  if(((tac.jobLv&&tac.jobLv[job])||0)>=3){ tacJobSubSkills(job).forEach(s=>order.push(s.id)); tacJobSubPassives(job).forEach(p=>order.push(p.id)); }
  const nxt=order.find(id=>!mastered.has(id));                    // dal solo mestiere si impara una abilità alla volta, nell'ordine
  if(nxt&&!map[nxt]){ const a=tacAbility(nxt); if(a) map[nxt]={id:nxt,need:tacApNeed(a),rate:TAC_JOB_RATE,src:"mestiere",from:TAC_JOBS[job].name}; }
  return Object.keys(map).map(k=>map[k]);
}
/* assegna PA: ritorna {learned:[id], prog:[{id,ap,need}]} */
function tacGainAp(tac, amount, items, level){
  amount=Math.max(0,+amount||0); const L=tacLearning(tac,items,tac.job), learned=[], prog=[]; tac.ap=tac.ap||{};
  L.forEach(l=>{ const add=Math.round(amount*l.rate); const cur=Math.min(l.need,(+tac.ap[l.id]||0)+add); tac.ap[l.id]=cur; prog.push({id:l.id,ap:cur,need:l.need});
    if(cur>=l.need&&tac.mastered.indexOf(l.id)<0){ tac.mastered.push(l.id); learned.push(l.id); } });
  if(learned.length) tac.slots=tacAutoSlots(tac,level);
  return {learned,prog};
}
/* Pietra di Studio: PA diretti su un'abilità in apprendimento */
function tacApplyStone(tac, id, items, level){
  const l=tacLearning(tac,items,tac.job).find(x=>x.id===id); if(!l) return null; tac.ap=tac.ap||{};
  tac.ap[id]=Math.min(l.need,(tac.ap[id]||0)+TAC_STONE_AP); let learned=false;
  if(tac.ap[id]>=l.need&&tac.mastered.indexOf(id)<0){ tac.mastered.push(id); learned=true; tac.slots=tacAutoSlots(tac,level); }
  return {ap:tac.ap[id],need:l.need,learned};
}
function tacMasteredJobs(tac){ let n=0; Object.keys(TAC_JOBS).forEach(j=>{ const ids=tacJobSkills(j).map(s=>s.id).concat(TAC_REACTIONS.filter(r=>r.job===j).map(r=>r.id),TAC_PASSIVES.filter(p=>p.job===j&&!p.sub).map(p=>p.id)); if(ids.length&&ids.every(id=>tac.mastered.indexOf(id)>=0)) n++; }); return n; }
function tacMasteryMul(tac){ return 1+0.03*Math.min(3,tac?tacMasteredJobs(tac):0); }
function tacGearStats(items){ const s={ac:0,atk:0,dmg:0,hp:0}; (items||[]).forEach(it=>{ s.ac+=it.ac||0; s.atk+=it.atk||0; s.dmg+=it.dmgBonus||0; s.hp+=it.hpBonus||0; if(it.slot==="gloves") s.dmg+=Math.floor((it.atk||0)/2); }); return s; }
/* catalogo oggetti didattici: [nome, slot, grado, [abilità], tipoArma, descrizione] */
const TAC_ITEMS_RAW = [["Ferro della Prima Guardia","weapon",0,["fendente","scudo_acciaio"],"spada","Forgiato nelle fucine militari ai piedi di Hollowmark."],["Corazza delle Sentinelle","armor",0,["scudo_acciaio","provocazione"],0,"Indossata dalle guardie che presidiano le mura orientali."],["Elmo del Primo Voto","helm",0,["disciplina","fendente"],0,"Conservato nelle caserme delle antiche guarnigioni."],["Guanti del Taglio Rapido","gloves",0,["pugnalata","passo_ombra"],0,"Usati dagli infiltratori delle strade sotterranee."],["Stivali del Ladro Silente","boots",0,["passo_ombra","ritirata"],0,"Ritrovati lungo i passaggi segreti della città vecchia."],["Sigillo della Brace Fredda","accessory",0,["dardo_arcano","fiamma"],0,"Custodito in una bottega di alchimia abbandonata."],["Bastone delle Due Fiamme","weapon",1,["dardo_arcano","concentrazione"],"bastone","Intagliato nel legno di un albero pietrificato."],["Tonaca del Devoto","armor",1,["luce_curativa","benedizione"],0,"Vestita dai guaritori dei villaggi di confine."],["Copricapo del Pellegrino","helm",1,["fede","luce_curativa"],0,"Rinvenuto presso un santuario dimenticato."],["Guanti del Tiratore","gloves",1,["freccia_precisa","trappola"],0,"Realizzati dai cacciatori delle foreste settentrionali."],["Calzari del Sentiero","boots",1,["occhio_cacciatore","freccia_precisa"],0,"Indossati dalle vedette delle terre selvagge."],["Ciondolo del Sangue Vivo","accessory",1,["ira","frantumaossa"],0,"Estratto dalle rovine di un'arena tribale."],["Lancia della Guardia Alta","weapon",2,["affondo","provocazione"],"lancia","Forgiata per i difensori dei valichi montani."],["Maglia delle Catene Rosse","armor",2,["spezzaguardia","disciplina"],0,"Rinvenuta in una fortezza caduta sotto assedio."],["Elmo del Duellante","helm",2,["contrattacco","disciplina"],0,"Appartenuto a un campione delle arene imperiali."],["Guanti della Lama Corta","gloves",2,["taglio_preciso","opportunista"],0,"Fabbricati nelle officine dei mercanti clandestini."],["Stivali della Fuga Stretta","boots",2,["schivata","ritirata"],0,"Nascosti in un rifugio sotto il quartiere mercantile."],["Anello della Scintilla","accessory",2,["scossa","concentrazione"],0,"Recuperato da un laboratorio colpito da un fulmine."],["Mazza del Custode Pallido","weapon",3,["luce_purificatrice","fede"],"mazza","Benedetta nei sotterranei di un monastero in rovina."],["Corazza del Cuore Saldo","armor",3,["scudo_sacro","intercessione"],0,"Appartenuta ai protettori della Cattedrale Sommersa."],["Elmo della Veglia Sacra","helm",3,["intercessione","fede"],0,"Custodito nelle cripte dei sacerdoti guerrieri."],["Guanti della Presa Ferrea","gloves",3,["frantumaossa","furia_reattiva"],0,"Forgiati nelle fornaci delle tribù del nord."],["Stivali del Salto Selvaggio","boots",3,["balzo_brutale","ira"],0,"Ritrovati presso le gole abitate dai clan selvaggi."],["Amuleto della Pelle Dura","accessory",3,["sangue_selvaggio","furia_reattiva"],0,"Ricavato da un antico rito delle montagne."],["Arco delle Foglie Scure","weapon",4,["raffica","marchio"],"arco","Costruito con legno nero delle foreste corrotte."],["Corazza del Passo Ombroso","armor",4,["veleno_lama","opportunista"],0,"Indossata dagli assassini della corte decaduta."],["Elmo dell'Occhio Vigile","helm",4,["mira_reattiva","occhio_cacciatore"],0,"Usato dalle sentinelle delle torri di frontiera."],["Guanti della Mano Fulminea","gloves",4,["scossa","scudo_magico"],0,"Rinvenuti tra le apparecchiature di una torre arcana."],["Stivali della Cenere Viva","boots",4,["balzo_brutale","furia_reattiva"],0,"Realizzati con cuoio trattato nelle miniere di brace."],["Medaglione della Mente Ferma","accessory",4,["concentrazione","barriera"],0,"Ritrovato nella biblioteca sigillata degli arcanisti."],["Martello della Guardia Spezzata","weapon",4,["spezzaguardia","contrattacco"],"martello","Forgiato per abbattere le difese dei colossi."],["Corazza della Runa Profonda","armor",4,["barriera","scudo_magico"],0,"Rinforzata con rune estratte dalle miniere abissali."],["Elmo della Furia Antica","helm",4,["ruggito","sangue_selvaggio"],0,"Rinvenuto in un sepolcro riservato ai capi tribù."],["Guanti del Fulmine Rapido","gloves",4,["mira_reattiva","raffica"],0,"Indossati dagli arcieri delle pattuglie di confine."],["Stivali della Soglia Nera","boots",4,["schivata","passo_ombra"],0,"Fabbricati nei laboratori segreti della città bassa."],["Anello della Luce Integra","accessory",4,["luce_purificatrice","benedizione"],0,"Consacrato presso le sorgenti sacre di Valdombra."],["Ascia della Terra Infranta","weapon",4,["terremoto","frantumaossa"],"ascia","Recuperata da una sala cerimoniale sotterranea."],["Corazza del Martire Silente","armor",4,["rinascita","intercessione"],0,"Rinvenuta nella cripta dei guaritori caduti."],["Bastone del Gelo Profondo","weapon",5,["gelo","barriera"],"bastone","Intagliato nel ghiaccio eterno delle Rovine Gelate."],["Corazza del Sangue Ardente","armor",5,["ira","terremoto"],0,"Forgiata con ferro estratto dalle montagne vulcaniche."],["Elmo del Giuramento Infranto","helm",5,["provocazione","ruggito"],0,"Appartenuto a un comandante caduto in disgrazia."],["Guanti del Colpo Fatale","gloves",5,["taglio_preciso","veleno_lama"],0,"Realizzati per i sicari della nobiltà decaduta."],["Stivali della Corsa Eterea","boots",5,["schivata","balzo_brutale"],0,"Ritrovati nei passaggi sospesi della Fortezza Infestata."],["Sigillo della Seconda Alba","accessory",5,["rinascita","luce_curativa"],0,"Custodito in un altare nascosto sotto la cattedrale."],["Spada della Guardia Eterna","weapon",5,["contrattacco","spezzaguardia"],"spada","Forgiata per i campioni dell'ultima guarnigione."],["Armatura della Tempesta","armor",5,["scudo_magico","scossa"],0,"Rivestita di frammenti di cristallo tempestoso."],["Elmo del Cacciatore Supremo","helm",5,["marchio","occhio_cacciatore"],0,"Indossato dai custodi delle foreste più remote."],["Guanti della Benedizione Rossa","gloves",5,["scudo_sacro","fede"],0,"Consacrati nel santuario dei martiri senza nome."],["Mazza del Sole Sepolto","weapon",6,["rinascita","luce_purificatrice"],"mazza","Riemersa dalle fondamenta di un tempio perduto."],["Corazza del Terremoto Antico","armor",6,["terremoto","sangue_selvaggio"],0,"Forgiata nel cuore incandescente della montagna."],["Elmo della Volontà Assoluta","helm",6,["disciplina","concentrazione"],0,"Custodito nella sala dei sovrani dimenticati."],["Guanti della Lama Fantasma","gloves",6,["opportunista","pugnalata"],0,"Rinvenuti nella dimora dell'ultimo maestro assassino."],["Stivali del Vento Cremisi","boots",6,["raffica","freccia_esplosiva"],0,"Creati con materiali recuperati dalle terre bruciate."],["Reliquiario della Freccia Ardente","accessory",6,["freccia_esplosiva","mira_reattiva"],0,"Racchiuso in una cassa sigillata sotto le mura antiche."],["Pugnale del Velo Silenzioso","weapon",3,["veleno_lama","passo_ombra"],"pugnale","Usato dalle spie che attraversano i canali sotterranei."],["Corazza delle Braci Guardiane","armor",2,["ira","furia_reattiva"],0,"Indossata dai guerrieri delle fornaci settentrionali."],["Elmo della Fiamma Vigile","helm",2,["fiamma","concentrazione"],0,"Ritrovato in un osservatorio degli antichi maghi."],["Guanti del Patto Benedetto","gloves",2,["benedizione","scudo_sacro"],0,"Conservati nell'infermeria di un monastero isolato."],["Stivali del Passo Selvatico","boots",2,["trappola","occhio_cacciatore"],0,"Utilizzati dai guardiacaccia delle paludi occidentali."],["Anello della Lama Riflessa","accessory",3,["affondo","contrattacco"],0,"Rinvenuto nel campo di addestramento dei veterani."],["Spada della Fenditura Profonda","weapon",3,["fendente","spezzaguardia"],"spada","Forgiata con acciaio nero delle fucine abbandonate."],["Corazza della Pietra Vigile","armor",4,["scudo_acciaio","disciplina"],0,"Recuperata dalle mura di una cittadella sotterranea."],["Elmo della Mente Arcana","helm",4,["scudo_magico","concentrazione"],0,"Appartenuto agli studiosi della torre degli astri."],["Guanti della Luce Bianca","gloves",4,["luce_curativa","intercessione"],0,"Usati dai guaritori nelle battaglie delle terre desolate."],["Stivali del Predatore Scarlatto","boots",4,["ritirata","schivata"],0,"Indossati dai ricognitori delle lande insanguinate."],["Anello del Tuono Silente","accessory",4,["scossa","mira_reattiva"],0,"Rinvenuto in una caverna attraversata da correnti arcane."],["Arco della Luna Spezzata","weapon",4,["freccia_precisa","marchio"],"arco","Costruito dagli arcieri che sorvegliavano le rovine lunari."],["Scudo della Muraglia", "armor", 3, ["colpo_scudo", "ordine_tattico"], 0, "Portato dalla guardia scelta che difese le porte nord."],["Corazza del Comandante", "armor", 4, ["muro_scudi", "tempra"], 0, "Appartenne a un capitano caduto sulle mura."],["Armatura delle Mille Battaglie", "armor", 5, ["pelle_orso", "ciclone"], 0, "Ogni ammaccatura racconta uno scontro sopravvissuto."],["Lama del Cavaliere Errante", "weapon", 3, ["carica", "colpo_furioso"], "spada", "Forgiata per chi combatte sempre in prima linea."],["Spadone del Giudice", "weapon", 5, ["colpo_decisivo", "maestria_armi"], "spada", "Si dice che non sbagli mai bersaglio."],["Ascia dell'Orda", "weapon", 4, ["scure_rotante", "carica_selvaggia"], "ascia", "Usata dai razziatori delle steppe di cenere."],["Martello del Furore", "weapon", 5, ["furia_cieca", "rappresaglia"], "martello", "Pesa quanto un'ira antica."],["Pugnale delle Mille Notti", "weapon", 3, ["doppia_lama", "sgambetto"], "pugnale", "Silenzioso come un respiro trattenuto."],["Stiletto dell'Ombra Lunga", "weapon", 5, ["colpo_mortale", "colpi_mirati"], "pugnale", "Mai estratto alla luce del sole."],["Arco del Cacciatore Silenzioso", "weapon", 3, ["tiro_gamba", "occhio_acuto"], "arco", "Costruito in legno di tasso bianco."],["Arco dell'Alba Rossa", "weapon", 5, ["tiro_perfetto", "pioggia_frecce"], "arco", "Le sue frecce fischiano prima di colpire."],["Arco del Veleno Lento", "weapon", 4, ["freccia_veleno", "passo_silvano"], "arco", "Le punte sono sempre umide."],["Bastone del Tuono Antico", "weapon", 4, ["catena_fulmini", "studioso"], "bastone", "Conserva l'eco di una tempesta."],["Bastone della Brace Viva", "weapon", 5, ["palla_fuoco", "meteora"], "bastone", "Tiepido anche d'inverno."],["Verga del Silenzio", "weapon", 3, ["silenzio_arcano", "accecare"], "bastone", "Intagliata con rune dell'oblio."],["Mazza dell'Alba", "weapon", 3, ["martello_sacro", "anatema"], "mazza", "Consacrata a un tempio dimenticato."],["Mazza del Giudizio Eterno", "weapon", 5, ["giudizio_divino", "cura_maggiore"], "mazza", "Pesa sulla coscienza di chi la impugna."],["Elmo del Vigile", "helm", 3, ["occhio_acuto", "rete"], 0, "Montato di sentinella sulla torre est."],["Cerchietto dello Studioso", "helm", 3, ["mente_lucida", "silenzio_arcano"], 0, "Indossato da chi legge sino all'alba."],["Corona del Saggio Guaritore", "helm", 4, ["preghiera_gruppo", "mani_gentili"], 0, "Aiuta a ricordare ogni preghiera."],["Maschera del Predatore", "helm", 4, ["tiro_furtivo", "passo_leggero"], 0, "Offusca il volto, non lo sguardo."],["Guanti del Fabbro di Guerra", "gloves", 3, ["ciclone", "maestria_armi"], 0, "Spessi quanto basta per afferrare il ferro rovente."],["Guanti del Tessitore d'Ombre", "gloves", 4, ["bomba_fumo", "colpi_mirati"], 0, "Tessuti con filo di notte."],["Manopole dell'Urlo Lacerante", "gloves", 4, ["urlo_lacerante", "pelle_dura"], 0, "Rimbombano quando serri i pugni."],["Guanti del Ragno", "gloves", 3, ["rete", "freccia_veleno"], 0, "Lasciano fili sottili dietro di sé."],["Stivali del Corriere", "boots", 3, ["passo_leggero", "parata"], 0, "Fatti per correre senza mai guardare indietro."],["Stivali del Saltatore", "boots", 4, ["salto_indietro", "tiro_gamba"], 0, "Ogni passo rimbalza un po' più in alto."],["Sandali del Pellegrino", "boots", 3, ["parata_sacra", "egida"], 0, "Consumati da cento santuari."],["Calzari dell'Eco Spezzato", "boots", 5, ["passo_etereo", "contrincantesimo"], 0, "Ogni passo lascia due impronte."],["Anello del Fulmine Domato", "accessory", 4, ["catena_fulmini", "mente_lucida"], 0, "Sfrigola quando lo sfreghi."],["Amuleto del Cuore Saldo", "accessory", 3, ["tempra", "parata"], 0, "Pulsa piano contro il petto."],["Medaglione della Luce Gentile", "accessory", 4, ["cura_maggiore", "aura_protettiva"], 0, "Tiepido come un mattino d'estate."],["Sigillo della Caccia Infinita", "accessory", 5, ["tiro_risposta", "occhio_acuto"], 0, "Inciso con la costellazione del Cervo."],["Talismano dell'Orso Grigio", "accessory", 4, ["pelle_orso", "ira_interiore"], 0, "Un dente grande quanto un pollice."],["Fibbia del Duellante", "accessory", 4, ["controffensiva", "riflessi_felini"], 0, "Appartenne a un maestro di scherma."]];
const TAC_ITEMS = TAC_ITEMS_RAW.map((r,i)=>({n:r[0],s:r[1],t:r[2],a:r[3],k:r[4]||"",l:r[5]||"",i}));
const TAC_STAT = {
  armor:{ac:[0,1,3,4,6,7,9]}, helm:{ac:[1,1,2,2,3,4,5],hp:[0,2,4,6,8,10,12]}, gloves:{atk:[1,1,2,2,3,4,5]}, boots:{ac:[1,1,1,2,2,3,4]},
  accessory:{hp:[0,4,6,8,12,16,20]}, weapon:{}
};
function tacItemPrice(t){ return Math.round(90*Math.pow(1.85,t)); }
function tacItemTemplate(tpl){                      // campi dell'oggetto (l'interfaccia aggiunge id, rarità, dado)
  const t=tpl.t, st=TAC_STAT[tpl.s]||{};
  const o={kind:tpl.s,slot:tpl.s,name:tpl.n,tier:t,qty:1,plus:0,stackable:false,ac:(st.ac&&st.ac[t])||0,atk:(st.atk&&st.atk[t])||0,hpBonus:(st.hp&&st.hp[t])||0,dmgBonus:0,
    teaches:tpl.a.map(id=>({id,ap:TAC_AP_TIER[t]})),didactic:true,lore:tpl.l,value:Math.round(tacItemPrice(t)/2.5)};
  if(tpl.k) o.tk=tpl.k; return o;
}
function tacShopStock(slotSeed, level, n){          // 8 oggetti a rotazione, coerenti col livello dell'eroe
  const r=tacRng(slotSeed>>>0), maxT=level>=40?6:level>=25?5:level>=16?4:level>=10?3:level>=5?2:1, pool=TAC_ITEMS.filter(x=>x.t<=maxT), out=[], used={};
  let g=0; while(out.length<Math.min(n||8,pool.length)&&g++<200){ const x=pool[Math.floor(r()*pool.length)]; if(used[x.i]) continue; if(x.t<maxT-2&&r()<0.6) continue; used[x.i]=1; out.push(x); }
  return out.sort((a,b)=>a.t-b.t||a.i-b.i);
}
function tacDropItem(rng, depth, boss, elite){      // ritorna un modello del catalogo o null
  const chance=boss?0.6:elite?0.3:0.1; if(rng()>=chance) return null;
  const t=Math.max(0,Math.min(6,Math.floor(depth/3)+(boss?1:0)+(rng()<0.25?1:0))), pool=TAC_ITEMS.filter(x=>x.t===t||x.t===t-1); if(!pool.length) return null;
  return pool[Math.floor(rng()*pool.length)];
}

/* =====================  TAPPA 4 «Incarichi e Leggi» (1.148.0): obiettivi, leggi, boss a fasi, schieramento, missioni  ===================== */
const TAC_LAWS = {
  nessuna_magia:{name:"Bando dell'Arcano",rule:"Sono vietate tutte le abilità magiche.",why:"I Custodi temono che la magia alteri le prove e risvegli ciò che dorme sotto Hollowmark.",seal:"Vietate le magie"},
  nessuna_cura:{name:"Editto del Sangue",rule:"Sono vietate tutte le abilità di cura.",why:"Nelle terre della Gilda il dolore è considerato parte del giuramento di ogni combattente.",seal:"Vietate le cure"},
  nessuna_spinta:{name:"Vincolo della Posizione",rule:"È vietato spingere o trascinare le unità nemiche.",why:"I Custodi non tollerano alterazioni forzate delle linee di combattimento.",seal:"Vietate le spinte"},
  passo_misurato:{name:"Decreto del Passo",rule:"Nessuna unità può muoversi per più di 3 caselle durante il proprio turno.",why:"La fretta ha già trascinato intere compagnie dentro imboscate senza ritorno.",seal:"Movimento massimo 3",hard:true},
  terra_piana:{name:"Legge della Terra",rule:"È vietato attaccare un bersaglio da una quota superiore.",why:"I Custodi considerano sleale trasformare l'altezza in un vantaggio contro chi combatte a terra.",seal:"Vietati gli attacchi dall'alto"},
  duello:{name:"Patto del Duello",rule:"Al massimo due alleati possono attaccare lo stesso bersaglio durante un giro.",why:"La Gilda pretende che ogni avversario abbia una possibilità di difendersi.",seal:"Due assalitori per bersaglio"},
  no_luce:{name:"Eclissi Consacrata",rule:"Sono vietate tutte le abilità di luce.",why:"La luce consacrata ha già provocato ustioni inspiegabili nelle cripte cittadine.",seal:"Vietate le abilità di luce"},
  no_elementi:{name:"Bando degli Elementi",rule:"Sono vietate le abilità di fiamma, gelo, fulmine, marea e radice.",why:"Le forze elementali disturbano le vene sotterranee che attraversano Hollowmark.",seal:"Vietati gli elementi"},
  no_oggetti:{name:"Restrizione dell'Alchimista",rule:"È vietato usare pozioni durante il combattimento.",why:"Le pozioni contraffatte hanno avvelenato tre pattuglie dei Custodi.",seal:"Vietate le pozioni"},
  no_fiamma:{name:"Silenzio della Brace",rule:"Sono vietate tutte le abilità di fiamma.",why:"Le fornaci abbandonate di Hollowmark reagiscono anche alla più piccola scintilla.",seal:"Vietate le abilità di fiamma"},
  no_retro:{name:"Codice del Volto",rule:"Sono vietati gli attacchi alle spalle.",why:"Un Custode deve guardare negli occhi chi condanna, anche quando rischia la propria vita.",seal:"Vietati gli attacchi alle spalle"},
  no_taglio:{name:"Bando della Lama",rule:"Sono vietate le armi da taglio: spade, asce e pugnali.",why:"Le lame impiegate durante il massacro del Vecchio Ponte portavano tutte lo stesso marchio.",seal:"Vietate le armi da taglio"}
};
const TAC_LAW_IDS = Object.keys(TAC_LAWS);
const TAC_OBJS = {
  annienta:{name:"Annientamento",short:"Nemici sconfitti {n}/{c}",icon:"⚔",long:"Eliminate ogni unità nemica presente sul campo.",win:"Il campo è vostro. Nessun nemico è rimasto in piedi.",lose:"La compagnia è stata sopraffatta."},
  boss:{name:"Eliminazione del bersaglio",short:"Abbatti il capo",icon:"☠",long:"Abbattete il comandante nemico. Gli altri nemici fuggiranno non appena cadrà.",win:"Il comandante è caduto. La Gilda riconosce la vostra vittoria.",lose:"La compagnia è stata sopraffatta."},
  sopravvivi:{name:"Resistenza",short:"Giri {n}/{c}",icon:"⏳",long:"Resistete all'assalto per il numero di giri stabilito. Non serve eliminare tutti.",win:"Avete resistito fino alla fine.",lose:"La linea ha ceduto prima del tempo."},
  scorta:{name:"Scorta",short:"Scorta all'uscita",icon:"🛡",long:"Conducete il superstite fino all'uscita senza lasciarlo cadere.",win:"La scorta è arrivata a destinazione.",lose:"La scorta è perduta."},
  conquista:{name:"Conquista",short:"Zona {n}/{c}",icon:"⚑",long:"Occupate la zona indicata e tenetela per il numero di giri richiesto.",win:"La posizione è sotto il vostro controllo.",lose:"La posizione è stata perduta."},
  fuga:{name:"Evacuazione",short:"Raggiungi l'uscita",icon:"➜",long:"Portate il vostro eroe fino al punto di fuga.",win:"L'eroe ha raggiunto la salvezza.",lose:"Non siete riusciti a fuggire."}
};
const TAC_RANKS = [{n:"Novizio",rep:0,t:"Voce alla Porta"},{n:"Iniziato",rep:100,t:"Lama di Recluta"},{n:"Avventuriero",rep:300,t:"Compagno di Strada"},{n:"Veterano",rep:650,t:"Scudo di Hollowmark"},{n:"Maestro",rep:1100,t:"Custode del Sigillo"},{n:"Leggenda",rep:1800,t:"Eroe della Gilda"}];
const TAC_MISSIONS = [
 {id:"cripta_01",title:"Il silenzio sotto la cripta",client:"Marta, archivista della Gilda",brief:"Dai registri sotterranei della vecchia cripta provengono rumori che nessun custode vuole più ascoltare. Una spedizione è scomparsa durante il recupero di un registro funerario.",tip:"Le colonne e le rovine interrompono le linee di tiro: usatele per avvicinarvi senza esporre i più fragili."},
 {id:"bosco_02",title:"Le radici della corruzione",client:"Elio, guardaboschi",brief:"Gli alberi a nord di Hollowmark hanno cominciato a crescere verso il basso, affondando le radici nelle tombe dimenticate. Chi si avventura tra i tronchi torna con ricordi che non gli appartengono.",tip:"Il bosco ripara dalle frecce ma brucia: attenzione al fuoco."},
 {id:"fogne_03",title:"Sei giri nelle fogne",client:"Nerio, ispettore civico",brief:"Una falla nei condotti ha riversato nelle fogne creature che si nutrono dei residui degli alchimisti. La pattuglia non può intervenire prima di aver chiuso le paratoie: dovrete resistere.",tip:"Il canale d'acqua taglia in due la squadra e conduce il fulmine, anche quello nemico."},
 {id:"miniere_04",title:"Il cuore della fornace",client:"Dario, caposquadra minerario",brief:"Dalle gallerie profonde arriva un battito metallico che fa tremare i sostegni. Gli operai giurano di aver visto un uomo fatto di ferro camminare dentro la fornace ancora accesa.",tip:"Le piattaforme alte aiutano chi tira da lontano, ma evitate le caselle di brace."},
 {id:"gelo_05",title:"Il cammino dei dispersi",client:"Lidia, guida delle rovine",brief:"Un gruppo di superstiti è rimasto intrappolato tra le mura gelate di un antico presidio. Il ghiaccio si sta aprendo sotto i loro passi e le creature delle rovine ne seguono già le tracce.",tip:"Sul ghiaccio si scivola oltre la cella prevista: lasciate un corridoio sicuro alla scorta."},
 {id:"cimitero_06",title:"La terra dei senza nome",client:"Rocco, custode del camposanto",brief:"Le lapidi del settore orientale sono state divelte dall'interno e il terreno cede attorno al mausoleo centrale. I Custodi vogliono la zona riconquistata prima che le tombe raggiungano le mura.",tip:"Conquistate le caselle attorno al mausoleo e chiudete i vialetti laterali ai nemici."},
 {id:"fortezza_07",title:"Le ossa del comandante",client:"Viola, inquisitrice",brief:"La fortezza non risponde più ai segnali della Gilda, ma ogni notte dalle sue torri si levano canti funebri. Vhal, un negromante creduto morto da decenni, ha trasformato le guardie cadute in un esercito senza sonno.",tip:"Conquistare la torre centrale dà il vantaggio di quota: non raggruppate le unità dove Vhal colpisce ad area."},
 {id:"santuario_08",title:"Fuga dal santuario",client:"Terenzio, erborista",brief:"Nel santuario abbandonato le radici hanno invaso le navate e bloccato l'antico passaggio verso valle. Un frammento di pietra verde è stato staccato dall'altare e qualcosa si è risvegliato sotto il pavimento.",tip:"Non serve vincere lo scontro: aprite la strada al vostro eroe e raggiungete l'uscita."},
 {id:"ponte_09",title:"Otto giri sull'abisso",client:"Silvano, comandante di pattuglia",brief:"Il Ponte dei Dannati è l'unico collegamento ancora praticabile tra le due sponde della gola. Una colonna di profughi deve attraversarlo mentre le sentinelle nemiche cercano di chiuderlo.",tip:"Sul ponte stretto una spinta può essere fatale: il posizionamento decide il rischio di caduta."},
 {id:"trono_10",title:"L'ultima legge del nulla",client:"Aurelia, Prima Custode",brief:"Il Trono del Discesista è tornato visibile oltre le mura che nessuna mappa di Hollowmark riconosce. Nihil attende sul seggio di pietra e ogni legge pronunciata nella sua presenza cancella una parte del mondo.",tip:"Durante lo scontro compaiono nuove leggi: tenete una formazione flessibile."}
];
/* boss a fasi: soglie 60% e 30% dei PF; gli effetti si applicano subito, prima della prossima attivazione */
const TAC_BOSSES = {
  forgiato:{hp:0.45,atk:0.88,name:"Il Forgiato",title:"Cuore delle Miniere",sprite:"golem",family:"Costrutti",base:"Stone Golem",skills:["martello_scoria","schegge_forgia"],
    phases:[{name:"Brace Dormiente",say:""},
      {name:"Fornace Vivente",say:"Le mie catene si spezzano. La fornace respira!",fx:{atk:1.1,skills:["ruggito_fornace"],summon:{name:"Goblin",n:2},status:{id:"paura",r:2,chance:80}}},
      {name:"Collera di Brace",say:"Diventerete cenere sotto il mio ultimo colpo!",fx:{atk:1.25,def:0.8,skills:["pugno_rovente"],tiles:{shape:"cross",r:3,ch:"b",turns:5}}}]},
  negromante:{hp:0.45,atk:0.88,name:"Vhal",title:"Signore della Fortezza Infestata",sprite:"lich",family:"Non Morti",base:"Lich",skills:["dardo_ombra","lancia_funebre"],
    phases:[{name:"Evocatore Sepolto",say:""},
      {name:"Coro dei Defunti",say:"Alzatevi, miei fedeli. La carne vi aspetta.",fx:{def:0.9,summon:{name:"Skeleton",n:2},skills:["mormorio_muto"],status:{id:"silenzio",r:2,chance:75}}},
      {name:"Danza d'Ossa",say:"Le vostre tombe sono già state scavate.",fx:{atk:1.2,skills:["danza_ossa"],tiles:{shape:"around",r:2,ch:"c",turns:6}}}]},
  discesista:{hp:0.28,atk:0.75,name:"Nihil",title:"Il Discesista",sprite:"demon",family:"Demoni",base:"Dragon Whelp",skills:["frattura_nome"],
    phases:[{name:"Giudizio Senza Volto",say:"La prima legge è questa: non vi è ritorno.",fx:{atk:1.05}},
      {name:"Divoratore di Nomi",say:"La seconda legge: persino il silenzio vi negherà.",fx:{atk:1.15,law:"no_luce",skills:["divora_nomi"],status:{id:"silenzio",r:2,chance:90}}},
      {name:"Fine del Mondo",say:"L'ultima legge: non sarete mai esistiti.",fx:{atk:1.3,def:0.85,law:"no_oggetti",skills:["fine_del_mondo"],tiles:{shape:"around",r:3,ch:"l",turns:8}}}]},
  guardiano:{name:"Guardiano",title:"Custode del piano",sprite:null,family:"Umanoidi",base:null,skills:[],
    phases:[{name:"Guardia",say:""},{name:"Furia del guardiano",say:"Non passerete!",fx:{atk:1.1,skills:["grido_guerra"]}},{name:"Ultimo respiro",say:"",fx:{atk:1.2,def:0.9}}]}
};
[
 MS("martello_scoria","Martello di Scoria","fis",{pt:2},R("mischia",1,1,2),A("singolo"),1.1,{},"Un colpo pesante che sfrutta la massa del costrutto."),
 MS("schegge_forgia","Schegge di Forgia","dist",{pt:2},R("bersaglio",1,4,4),A("singolo"),0.95,{},"Lancia frammenti metallici contro un bersaglio distante."),
 MS("ruggito_fornace","Ruggito di Fornace","mag",{pm:4},R("se",0,0,0),A("cerchio",2),0.8,{elem:"fiamma",status:{id:"paura",chance:85},hostile:true},"Un boato rovente investe le unità vicine e diffonde il terrore."),
 MS("pugno_rovente","Pugno Rovente","fis",{pt:3},R("mischia",1,1,2),A("croce",2),1.35,{elem:"fiamma",ignoreFacing:true},"Un pugno incandescente investe le caselle a croce."),
 MS("lancia_funebre","Lancia Funebre","dist",{pm:3},R("bersaglio",2,6,4),A("singolo"),1.3,{elem:"ombra"},"Una lancia d'ombra perfora il bersaglio da lontano."),
 MS("mormorio_muto","Mormorio Muto","mag",{pm:4},R("bersaglio",1,4,4),A("singolo"),0.8,{elem:"ombra",status:{id:"silenzio",chance:90}},"Una voce sepolta soffoca la magia del bersaglio."),
 MS("danza_ossa","Danza d'Ossa","mag",{pm:5},R("se",0,0,0),A("cerchio",2),1.2,{elem:"ombra",hostile:true},"Una tempesta di ossa attraversa le caselle circostanti."),
 MS("frattura_nome","Frattura del Nome","mag",{pm:3},R("bersaglio",1,5,4),A("singolo"),1.0,{elem:"ombra"},"Una lacerazione oscura ferisce il bersaglio dall'interno."),
 MS("divora_nomi","Divora Nomi","mag",{pm:5},R("bersaglio",1,4,4),A("singolo"),1.15,{elem:"ombra",status:{id:"silenzio",chance:100}},"Nihil cancella una voce dalla memoria del mondo."),
 MS("fine_del_mondo","Fine del Mondo","mag",{pm:8},R("bersaglio",1,5,4),A("cerchio",3),1.5,{elem:"ombra"},"Un'onda di annientamento travolge un'intera zona."),
 MS("freccia_corrotta","Freccia Corrotta","dist",{pt:2},R("arco",2,5,5),A("singolo"),1.0,{},"Una freccia scoccata da lontano."),
 MS("cura_cinerea","Rito Cinereo","supp",{pm:4},R("bersaglio",1,3,3),A("singolo"),0,{hostile:true,elem:"ombra",status:{id:"debolezza",chance:80}},"Indebolisce il bersaglio."),
].forEach(s=>{ TAC_MON_SKILL_BY_ID[s.id]=s; TAC_MON_SKILLS.push(s); });
/* creature nuove (sprite riusati) */
Object.assign(TAC_MONSTER_TABLE,{
  "Arciere Corrotto":["e_distanza",4,3,1,"fisico",2,5],"Arciere Scheletrico":["e_distanza",4,3,1,"fisico",2,5],
  "Cavaliere Caduto":["e_mischia",4,2,0,"fisico",1,1],"Sciamano Cinereo":["e_mago",4,2,0,"ombra",1,3],
  "Mago Annegato":["e_mago",4,2,0,"ombra",1,4],"Sacerdote delle Ceneri":["e_mago",3,2,-1,"ombra",1,3],
  "Guardia Infernale":["e_mischia",4,2,1,"fisico",1,1],"Capitano Dannato":["e_mischia",4,2,1,"fisico",1,1]});
Object.assign(TAC_MON_SKILLS_OF,{"Arciere Corrotto":["freccia_corrotta"],"Arciere Scheletrico":["freccia_corrotta"],"Cavaliere Caduto":["frantumaossa_o","scudo_ossa"],
  "Sciamano Cinereo":["dardo_ombra","risata"],"Mago Annegato":["tocco_ombra","dardo_ombra"],"Sacerdote delle Ceneri":["cura_cinerea","silenzio_lich"],
  "Guardia Infernale":["morso_ardente","frantumaossa_o"],"Capitano Dannato":["frantumaossa_o","grido_guerra"]});
Object.assign(TAC_MON_PROFILE,{"Arciere Corrotto":"cacciatore","Arciere Scheletrico":"cacciatore","Cavaliere Caduto":"difensivo","Sciamano Cinereo":"supporto","Mago Annegato":"cacciatore","Sacerdote delle Ceneri":"supporto","Guardia Infernale":"aggressivo","Capitano Dannato":"aggressivo"});
/* ruolo della mappa -> creatura: [nome base, sprite, famiglia, elite] */
function tacSpecCreature(spec, L, idx){
  const p=String(spec).split("/"), fam=p[0], role=p[1]||"mischia";
  if(role.indexOf("boss:")===0) return {boss:role.slice(5)};
  const T={
   "umanoide/mischia":[["Goblin","goblin","Umanoidi"],["Gnoll","gnoll","Umanoidi"],["Orc","orc","Umanoidi"]],
   "umanoide/distanza":[["Arciere Corrotto","gnoll","Umanoidi"]],
   "umanoide/mago":[["Sciamano Cinereo","goblin","Umanoidi"]],
   "umanoide/supporto":[["Sciamano Cinereo","goblin","Umanoidi"]],
   "umanoide/elite":[["Cavaliere Caduto","orc","Umanoidi",1]],
   "non_morto/mischia":[["Skeleton","skeleton","Non Morti"]],
   "non_morto/distanza":[["Arciere Scheletrico","skeleton","Non Morti"]],
   "non_morto/mago":[["Mago Annegato","wraith","Non Morti"],["Wraith","wraith","Non Morti"]],
   "non_morto/supporto":[["Sacerdote delle Ceneri","lich","Non Morti"]],
   "non_morto/elite":[["Wraith","wraith","Non Morti",1]],
   "bestia/mischia":[["Dire Wolf","beast","Bestie"],["Troll","troll","Bestie"]],
   "bestia/distanza":[["Giant Spider","spider","Bestie"]],
   "bestia/elite":[["Troll","troll","Bestie",1]],
   "costrutto/mischia":[["Stone Golem","golem","Costrutti"]],
   "elementale/mago":[["Ember Elemental","elemental","Elementali"]],
   "demone/mischia":[["Guardia Infernale","demon","Demoni"]],
   "demone/elite":[["Capitano Dannato","demon","Demoni",1]]
  };
  const list=T[fam+"/"+role]||T[fam+"/mischia"]||T["umanoide/mischia"];
  let k=0; if(list.length>1){ k=L<6?0:(L<12?Math.min(1,list.length-1):list.length-1); if(list[k][0]==="Troll"&&L<14) k=0; }
  const r=list[k]; return {name:r[0],sprite:r[1],family:r[2],elite:!!r[3]};
}
/* nemici di una missione: elenco di {enemy,mon,dl} pronto per tacEnemyOpts (nessun Math.random) */
function tacMissionEnemies(mapId, L, rank, nAl){
  const M=TAC_MAPS[mapId], out=[], isB=M.e.some(e=>/boss:/.test(e[2])), early=(L<=3), want=isB?Math.max(early?2:3,Math.min(M.e.length,(nAl||3)-1)):Math.max(early?2:4,Math.min(M.e.length,(nAl||3)+(early?0:2)));
  const bossI=[], rest=[]; M.e.forEach((e,i)=>{ (/boss:/.test(e[2])?bossI:rest).push(i); });
  const sel=bossI.concat(rest).slice(0,want).sort((a,b)=>a-b), depth=1+0.55*(rank-1);
  sel.forEach(i=>{ const e=M.e[i], c=tacSpecCreature(e[2],L,i), dl=e[3]|0;
    if(c.boss){ out.push({slot:i,boss:c.boss,dl}); return; }
    out.push({slot:i,enemy:{name:c.name,baseName:c.name,sprite:c.sprite,elite:c.elite,boss:false,xp:0,mission:true},mon:{tier:"Comune",family:c.family},dl,depth}); });
  return out;
}
function tacBossEnemy(bossId, L, rank, base){
  const B=TAC_BOSSES[bossId]; const row=TAC_MONSTER_TABLE[B.base]||TAC_MONSTER_TABLE["Orc"];
  return {name:B.name,baseName:B.base||"Orc",sprite:B.sprite||"orc",boss:true,elite:false,xp:0,mission:true,bossId,title:B.title};
}
/* opzioni dell'unita' boss: statistiche da boss, abilita' proprie, fasi */
function tacBossOpts(bossId, L, rank, extra){
  const B=TAC_BOSSES[bossId]; const en=bossId==="guardiano"?(extra||{}):tacBossEnemy(bossId,L,rank);
  const base=B.base&&TAC_MONSTER_TABLE[B.base]?B.base:null;
  const o=tacEnemyOpts(Object.assign({},en,{boss:true,baseName:base||en.baseName}),null,L,Math.max(1,Math.round(1+0.55*(rank-1))));
  if(bossId!=="guardiano"){ o.name=B.name; o.skills=B.skills.slice().concat((TAC_MON_SKILLS_OF[B.base]||[]).slice(0,1)); o.profile="boss"; o.family=B.family; o.sprite=B.sprite; }
  o.hpMul=(o.hpMul||1)*(B.hp||1); o.atkMul=(o.atkMul||1)*(B.atk||1); o.bossId=bossId; o.bossObj=!!(extra&&extra.bossObj); return o;
}
function tacLevelFor(L, rank, dl){ return Math.max(1,tacEnemyLevel(L,1+0.55*(rank-1))+(dl|0)); }

/* ---------- leggi: controllo unico (anche per l'IA alleata) ---------- */
const TAC_CUT=["spada","ascia","pugnale"];
function tacCutter(u){ const wk=u.wk&&u.wk.length?u.wk:(u.job==="guerriero"||u.job==="ladro"||u.job==="barbaro"||u.job==="cavaliere"||u.job==="duellante"||u.job==="assassino"?["spada"]:[]); return wk.some(k=>TAC_CUT.indexOf(k)>=0); }
const TAC_LAW_CHECK = {
  nessuna_magia:(st,u,sk)=>sk.fam==="mag",
  nessuna_cura:(st,u,sk)=>sk.fam==="cura",
  nessuna_spinta:(st,u,sk)=>!!(sk.push&&sk.push>0),
  terra_piana:(st,u,sk,ts)=>tacIsHostile(sk)&&sk.pow>0&&ts.some(d=>d.team!==u.team&&tacCell(tacMapOf(st.mapId),u.x,u.y).z>tacCell(tacMapOf(st.mapId),d.x,d.y).z),
  duello:(st,u,sk,ts)=>tacIsHostile(sk)&&sk.pow>0&&ts.some(d=>{ const r=st.duel&&st.duel[d.id]; return r&&r.r===(st.round||0)&&r.a.length>=2&&r.a.indexOf(u.id)<0; }),
  no_luce:(st,u,sk)=>sk.elem==="luce",
  no_elementi:(st,u,sk)=>["fiamma","gelo","fulmine","marea","radice"].indexOf(sk.elem)>=0,
  no_oggetti:(st,u,sk)=>!!sk.potion,
  no_fiamma:(st,u,sk)=>sk.elem==="fiamma",
  no_retro:(st,u,sk,ts)=>tacIsHostile(sk)&&sk.pow>0&&ts.some(d=>d.team!==u.team&&tacFacingClass({x:u.x,y:u.y},{x:d.x,y:d.y,f:d.f})==="retro"),
  no_taglio:(st,u,sk)=>sk.fam==="fis"&&!sk.mon&&sk.pow>0&&tacCutter(u)
};
function tacLawCheckAct(st,u,sk,targets){
  if(!st||!u||u.team!=="a"||!st.laws||!st.laws.length) return null;
  const ts=targets||[]; for(const id of st.laws){ const f=TAC_LAW_CHECK[id]; if(f&&f(st,u,sk,ts)) return id; } return null;
}
function tacLawsFor(st,u,sk){          // per il menu: legge violata da un'abilità in modo indipendente dal bersaglio (sigillo)
  if(!st||!u||u.team!=="a"||!st.laws) return null;
  for(const id of st.laws){ if(id==="terra_piana"||id==="duello"||id==="no_retro") continue; const f=TAC_LAW_CHECK[id]; if(f&&f(st,u,sk,[])) return id; } return null;
}
function tacPenalize(st,u,lawId,ev){
  u.amm=(u.amm||0)+1; st.ammTot=(st.ammTot||0)+1; st.lawViol=st.lawViol||{}; st.lawViol[lawId]=(st.lawViol[lawId]||0)+1;
  ev.push({t:"amm",id:u.id,law:lawId,n:u.amm,tot:st.ammTot});
  if(u.amm>=3){ u.amm=0; u.cond=3; st.condanne=(st.condanne||0)+1; ev.push({t:"condanna",id:u.id}); }
}
function tacNoteDuel(st,u,sk,targets){ if(!st.laws||st.laws.indexOf("duello")<0||!tacIsHostile(sk)||!(sk.pow>0)) return; st.duel=st.duel||{}; targets.forEach(d=>{ if(d.team===u.team) return; let r=st.duel[d.id]; if(!r||r.r!==(st.round||0)) r=st.duel[d.id]={r:st.round||0,a:[]}; if(r.a.indexOf(u.id)<0) r.a.push(u.id); }); }

/* ---------- schieramento ---------- */
function tacDeployCells(st){ const M=TAC_MAPS[st.mapId]; return (M.d&&M.d.length?M.d:M.a).map(c=>c.slice()); }
function tacDeployMove(st,uid,x,y){
  if(!st.deploying) return false; const cells=tacDeployCells(st); if(!cells.some(c=>c[0]===x&&c[1]===y)) return false;
  const u=tacUnit(st,uid); if(!u||u.team!=="a"||u.vip) return false; const o=tacAt(st,x,y);
  if(o&&(o.team!=="a"||o.vip)) return false;
  if(o&&o!==u){ o.x=u.x; o.y=u.y; } u.x=x; u.y=y; return true;
}
function tacFaceFoes(st){ const foes=tacAlive(st,"e"); st.units.forEach(u=>{ if(u.team!=="a"||!foes.length) return; let b=foes[0],bd=1e9; foes.forEach(o=>{ const dd=Math.abs(o.x-u.x)+Math.abs(o.y-u.y); if(dd<bd){bd=dd;b=o;} }); u.f=tacDirTo(u.x,u.y,b.x,b.y); }); }
function tacDeployAuto(st){
  const cells=tacDeployCells(st), foes=tacAlive(st,"e"); const cx=foes.reduce((s,f)=>s+f.x,0)/Math.max(1,foes.length), cy=foes.reduce((s,f)=>s+f.y,0)/Math.max(1,foes.length);
  cells.sort((a,b)=>(Math.abs(a[0]-cx)+Math.abs(a[1]-cy))-(Math.abs(b[0]-cx)+Math.abs(b[1]-cy))||a[1]-b[1]||a[0]-b[0]);
  const al=st.units.filter(u=>u.team==="a"&&!u.vip), front=u=>(u.kind==="melee"?0:u.kind==="ranged"?2:3)+(u.job==="chierico"?1:0);
  al.sort((a,b)=>front(a)-front(b)||(a.main?-1:0)-(b.main?-1:0)||a.id.localeCompare(b.id));
  al.forEach((u,i)=>{ const c=cells[i]||cells[cells.length-1]; u.x=c[0]; u.y=c[1]; }); tacFaceFoes(st);
}
function tacDeployEnd(st){ if(!st.deploying) return []; st.deploying=false; tacFaceFoes(st); return tacBeginTurn(st); }

/* ---------- obiettivi, giri, rinforzi, fasi dei boss ---------- */
function tacObjCells(o){ return o.k==="conquista"?(o.zone||[]):o.k==="fuga"?(o.exit||[]):o.k==="scorta"&&o.exit?[o.exit]:[]; }
function tacObjProgress(st){
  const o=st.obj||{k:"annienta"}, foes=st.units.filter(u=>u.team==="e"&&!u.summoned);
  if(o.k==="annienta"){ const dead=foes.filter(u=>!u.alive).length; return {n:dead,c:foes.length}; }
  if(o.k==="sopravvivi") return {n:Math.min(o.n,st.round||0),c:o.n};
  if(o.k==="conquista") return {n:Math.min(o.n,st.hold||0),c:o.n};
  return {n:0,c:0};
}
function tacObjText(st){ const o=st.obj||{k:"annienta"}, D=TAC_OBJS[o.k], p=tacObjProgress(st); return D.short.replace("{n}",p.n).replace("{c}",p.c); }
function tacRoundTick(st,ev){
  st.rcAcc=(st.rcAcc||0)+1; if(st.rcAcc<tacAlive(st).length) return false;
  st.rcAcc=0; st.round=(st.round||0)+1; ev.push({t:"round",n:st.round});
  const o=st.obj||{};
  if(o.k==="conquista"){ const z=o.zone||[], ally=tacAlive(st,"a").some(u=>z.some(c=>c[0]===u.x&&c[1]===u.y)), foe=tacAlive(st,"e").some(u=>z.some(c=>c[0]===u.x&&c[1]===u.y)); st.hold=(ally&&!foe)?(st.hold||0)+1:0; ev.push({t:"hold",n:st.hold}); }
  (st.reinf||[]).forEach(rf=>{ if(rf.done||(st.round||0)<rf.r) return; rf.done=1; const cells=rf.at||[]; let k=0;
    rf.o.forEach(op=>{ let p=null; for(let i=0;i<cells.length+12&&!p;i++){ const c=cells[(k+i)%Math.max(1,cells.length)]; if(!c) break; const cand=[[c[0],c[1]],[c[0]+1,c[1]],[c[0]-1,c[1]],[c[0],c[1]+1],[c[0],c[1]-1]]; p=cand.find(q=>tacCellFree(st,q[0],q[1],null))||null; } k++;
      if(!p) return; let n=0; st.units.forEach(x=>{ const m=/^e(\d+)$/.exec(x.id); if(m) n=Math.max(n,+m[1]); }); const nu=tacMakeUnit(op,"e"+(n+1)); nu.x=p[0]; nu.y=p[1]; nu.f=2; nu.ct=30; nu.reinf=true; st.units.push(nu); ev.push({t:"summon",id:nu.id,x:p[0],y:p[1],by:null,reinf:true}); }); ev.push({t:"reinf",n:rf.o.length}); });
  return true;
}
function tacCheckEnd(st, ev){
  if(st.over) return;
  const o=st.obj||{k:"annienta"}, foes=tacAlive(st,"e"), al=tacAlive(st,"a"), squad=al.filter(u=>!u.vip);
  const win=why=>{ st.over="victory"; st.why=why; ev.push({t:"end",r:"victory",why}); };
  const lose=why=>{ st.over="defeat"; st.why=why; ev.push({t:"end",r:"defeat",why}); };
  if(!squad.length) return lose("squad");
  if(o.k==="scorta"){ const v=st.units.find(u=>u.vip); if(v&&!v.alive) return lose("vip"); if(v&&o.exit&&v.x===o.exit[0]&&v.y===o.exit[1]) return win("scorta"); }
  if(o.k==="fuga"){ const h=st.units.find(u=>u.main); if(h&&!h.alive) return lose("hero"); if(h&&(o.exit||[]).some(c=>c[0]===h.x&&c[1]===h.y)) return win("fuga"); }
  if(o.k==="boss"){ const b=st.units.find(u=>u.bossObj); if(b&&!b.alive){ foes.forEach(f=>{ f.alive=false; f.hp=0; f.fled=true; f.crystal=false; ev.push({t:"flee",id:f.id}); }); return win("boss"); } }
  if(o.k==="sopravvivi"&&(st.round||0)>=o.n) return win("giri");
  if(o.k==="conquista"&&(st.hold||0)>=o.n) return win("zona");
  if(!foes.length&&(o.k==="annienta"||o.k==="boss"||o.k==="sopravvivi"||o.k==="conquista"||o.k==="scorta"||o.k==="fuga")) return win("annienta");
}
function tacBossPhaseOf(u){ const f=u.hp/u.maxHp; return f>0.6?1:f>0.3?2:3; }
function tacApplyPhase(st,u,n,ev){
  const B=TAC_BOSSES[u.bossId]; if(!B) return; const P=B.phases[n-1]||{}, fx=P.fx||{};
  if(fx.atk){ u.atk=Math.round(u.atk*fx.atk); u.mat=Math.round(u.mat*fx.atk); } if(fx.def){ u.def=Math.round(u.def*fx.def); u.rsd=Math.round(u.rsd*fx.def); }
  (fx.skills||[]).forEach(id=>{ if(u.skills.indexOf(id)<0) u.skills.push(id); });
  ev.push({t:"phase",id:u.id,n,name:P.name||("Fase "+n),say:P.say||""});
  const rng=tacRngOf(st);
  if(fx.law){ st.laws=st.laws||[]; if(st.laws.indexOf(fx.law)<0){ st.laws.push(fx.law); ev.push({t:"law",law:fx.law}); } }
  if(fx.summon){ const free=[]; for(let dy=-3;dy<=3;dy++)for(let dx=-3;dx<=3;dx++){ if(Math.abs(dx)+Math.abs(dy)<=3&&(dx||dy)&&tacCellFree(st,u.x+dx,u.y+dy,null)) free.push([u.x+dx,u.y+dy]); } free.sort((a,b)=>(Math.abs(a[0]-u.x)+Math.abs(a[1]-u.y))-(Math.abs(b[0]-u.x)+Math.abs(b[1]-u.y))||a[1]-b[1]||a[0]-b[0]);
    for(let i=0;i<fx.summon.n&&free.length;i++){ const p=free.shift(); const nu=tacSummonUnit(st,u,fx.summon.name,p); if(nu) ev.push({t:"summon",id:nu.id,x:p[0],y:p[1],by:u.id}); } }
  if(fx.tiles){ const T=fx.tiles, cells=[]; const map=tacMapOf(st.mapId);
    for(let dy=-T.r;dy<=T.r;dy++)for(let dx=-T.r;dx<=T.r;dx++){ const d=Math.abs(dx)+Math.abs(dy); if(!d||d>T.r) continue; if(T.shape==="cross"&&dx&&dy) continue; if(T.shape==="ring"&&d<T.r) continue; cells.push([u.x+dx,u.y+dy]); }
    st.tov=st.tov||{}; cells.forEach(c=>{ const cell=tacCell(map,c[0],c[1]); if(!cell||cell.terrain.block||tacAt(st,c[0],c[1])||tacCrystalAt(st,c[0],c[1])) return; if(T.ch==="c"&&(T.shape==="around")&&((c[0]+c[1])%2)) return;
      const k=c[0]+","+c[1]; if(st.tov[k]&&st.tov[k].until==null&&false) return; st.tov[k]={ch:T.ch,fx:null,until:st.turnNo+(T.turns||5)*Math.max(2,tacAlive(st).length)}; ev.push({t:"terrain",x:c[0],y:c[1],ch:T.ch,fx:null}); }); }
  if(fx.status){ tacAlive(st,u.team==="a"?"e":"a").forEach(d=>{ if(Math.abs(d.x-u.x)+Math.abs(d.y-u.y)<=fx.status.r&&rng()*100<fx.status.chance) tacAddStatus(st,d,fx.status.id,null,u.id,ev); }); }
  st.rng=rng.get();
}
function tacCheckPhases(st,ev){
  st.units.forEach(u=>{ if(!u.bossId||!u.alive) return; const n=tacBossPhaseOf(u); while((u.phase||1)<n){ u.phase=(u.phase||1)+1; tacApplyPhase(st,u,u.phase,ev); } });
}
/* ---------- grado, premi di battaglia ---------- */
const TAC_GRADES=["C","B","A","S"];
function tacLawsRespected(st){ const ids=(st.laws0||st.laws||[]).filter(id=>!(TAC_LAWS[id]&&TAC_LAWS[id].hard)); return ids.filter(id=>!(st.lawViol&&st.lawViol[id])).length; }
function tacGradeOf(st){
  const M=TAC_MAPS[st.mapId]||{}, par=M.par||12, ko=st.units.filter(u=>u.team==="a"&&!u.summoned&&!u.vip&&!u.alive).length;
  let g=3; if((st.round||0)>par) g--; g-=Math.min(2,ko); g-=((st.ammTot||0)>=3?2:(st.ammTot||0)>=1?1:0); g-=(st.condanne||0);
  return Math.max(0,Math.min(3,g));
}
function tacBattleMuls(st){ const bon=Math.min(0.2,0.05*tacLawsRespected(st)), a=st.ammTot||0; return {xp:1+bon-(a>=1?0.10:0),gold:1+bon-(a>=2?0.25:0),bonus:bon}; }
function tacXpNeed(l){ return Math.round(60*Math.pow(l,1.65)); }
function tacMissionReward(L,rank,grade,first){
  const gm=[1,1.1,1.25,1.5][grade]||1, dxp=Math.max(40,tacXpNeed(L+1)-tacXpNeed(L)), f=first?1:0.5;
  const xp=Math.round(dxp*(0.30+0.05*rank)*gm*f), gold=3*Math.round((xp*0.8+20*rank)*(first?1:0.8));
  const pa=Math.round((12+3*rank+[0,3,6,10][grade])*(first?1:0.5)), rep=first?30+grade*15:2+grade;
  return {xp,gold,pa,rep};
}
function tacRankOf(rep){ let i=0; TAC_RANKS.forEach((r,k)=>{ if(rep>=r.rep) i=k; }); const nx=TAC_RANKS[i+1]||null; return {i,rank:TAC_RANKS[i],next:nx}; }
function tacMissionUnlocked(tm,idx){ if(idx<=0) return true; const prev=TAC_MISSIONS[idx-1]; return !!(tm&&tm.cleared&&tm.cleared[prev.id]); }

/* ---------- 1.5.0: campagna a capitoli e mappa del mondo ---------- */
const TAC_CAMP={"cast": [{"id": "marta", "name": "Marta", "role": "archivista della Gilda, mentore", "look": "Donna sulla sessantina, dita macchiate d'inchiostro, occhiali legati con lo spago.", "bio": "Custodisce i registri sotterranei della Gilda. Parla poco e scrive tutto. Sospetta da anni che i nomi cancellati non siano un errore, e manda l'eroe a cercarne la prova."}, {"id": "elio", "name": "Elio", "role": "guardaboschi, compagno", "look": "Uomo alto e asciutto, mantello color corteccia, un machete consumato alla cintura.", "bio": "Ha passato trent'anni nel bosco a nord e si fida più degli alberi che dei Custodi. Parla per frasi corte, regge la porta mentre gli altri entrano."}, {"id": "lidia", "name": "Lidia", "role": "guida delle rovine, compagna", "look": "Ragazza minuta con una sciarpa rossa e due coltelli da guida alla schiena.", "bio": "Conosce ogni presidio della regione e ogni scorciatoia. Ironica, veloce, odia le scuse. Ha perso parenti nel gelo e non lo dice a nessuno."}, {"id": "viola", "name": "Viola", "role": "inquisitrice, rivale", "look": "Armatura nera lucidata a specchio, capelli raccolti, sguardo fermo e senza sorriso.", "bio": "Inquisitrice della Gilda, crede nelle Leggi come in un dovere. Dubita dell'eroe e di tutti, ma fa di ogni sospetto un'indagine, mai un'accusa a vuoto."}, {"id": "silvano", "name": "Silvano", "role": "comandante di pattuglia, traditore ambiguo", "look": "Soldato tarchiato con una cicatrice sul sopracciglio e il mantello della pattuglia sempre sporco.", "bio": "Comanda la pattuglia civica. Ubbidisce a Aurelia e nasconde qualcosa. Non dice mai tutto, e quel che tace è sempre a vantaggio di qualcun altro."}, {"id": "aurelia", "name": "Aurelia", "role": "Prima Custode", "look": "Donna dal portamento regale, veste grigio perla, sigillo d'argento al collo.", "bio": "Guida i Custodi da trent'anni. Ha imposto le Leggi per salvare la città, e ne ha firmato il prezzo. Parla con calma, come chi ha già deciso."}, {"id": "vhal", "name": "Vhal", "role": "negromante, boss della fortezza", "look": "Figura emaciata in tunica color cenere, occhi accesi di luce verde, voce da corridoio vuoto.", "bio": "Un tempo Custode, poi cancellato dai registri da una Legge firmata. Comanda l'esercito dei caduti per riavere il proprio nome."}, {"id": "nihil", "name": "Nihil", "role": "Discesista, nemico finale", "look": "Uomo senza età, vestito di grigio, seduto sul trono di pietra con le mani sulle ginocchia.", "bio": "Il Discesista. Ogni Legge dei Custodi è stata sua prima. Parla piano, con cortesia, e non ha mai alzato la voce."}], "prologue": [{"who": "narratore", "text": "Hollowmark ha una regola per ogni strada. Nessuno ricorda chi le abbia scritte."}, {"who": "aurelia", "text": "Le Leggi ci tengono vivi. Chi le rispetta torna a casa, chi le infrange paga."}, {"who": "marta", "text": "Paga cosa, Prima Custode? Nei registri non c'è mai scritto."}, {"who": "aurelia", "text": "Nei registri c'è scritto quel che serve. Marta, hai una recluta: usala."}, {"who": "marta", "text": "Ti mando sotto la cripta. Torna con il registro funerario, e con tutte le dita."}, {"who": "eroe", "text": "Parto all'alba. Il resto lo scoprirò per strada."}], "chapters": [{"mission": "cripta_01", "chapter": 1, "title": "Il registro dei nomi cancellati", "intro": [{"who": "narratore", "text": "Nella cripta l'aria sa di sale e di candele spente da secoli. Dal fondo viene un colpo, poi un altro, a ritmo."}, {"who": "marta", "text": "Il registro funerario è nella nicchia est. Gli altri sono scesi per lo stesso motivo e nessuno ha risposto al richiamo."}, {"who": "eroe", "text": "Cosa c'è scritto di tanto prezioso?"}, {"who": "marta", "text": "Nomi. Solo nomi, e accanto a ciascuno una data. Alcune date non sono ancora arrivate."}, {"who": "elio", "text": "Io tengo la porta. Le cripte mi mettono addosso voglia di cielo."}], "win": [{"who": "narratore", "text": "Il registro è chiuso con un nastro nero. Ogni pagina ha un nome cancellato con cura, a mano."}, {"who": "marta", "text": "Questa grafia è quella di un Custode. Per ora non dirlo a nessuno."}, {"who": "elio", "text": "Fuori l'aria è buona. Andiamo prima che la cripta cambi idea."}], "lose": [{"who": "narratore", "text": "Le torce si spengono una alla volta. Qualcuno vi trascina fuori per il bavero."}, {"who": "marta", "text": "Sei vivo, e basta così. Il registro resta là sotto, e ci tornerai."}], "note": "Nella cripta ho preso il registro: i nomi cancellati sono scritti a mano da un Custode. Marta mi ha detto di tacere.", "hook": "Marta non dorme: tra i nomi cancellati ne ha riconosciuto uno, e la sua ultima data cade tra pochi giorni, nel bosco a nord."}, {"mission": "bosco_02", "chapter": 2, "title": "Radici verso il basso", "intro": [{"who": "elio", "text": "Gli alberi crescono all'ingiù. In trent'anni di bosco non l'avevo mai visto."}, {"who": "narratore", "text": "Le radici affiorano dal terreno come dita in cerca di una presa. Da una tomba antica sale un sussurro di donna."}, {"who": "lidia", "text": "Mi manda Marta. Io conosco le rovine, non questo bosco, ma i segni so leggerli."}, {"who": "eroe", "text": "Quel ricordo che ho appena avuto non è mio."}, {"who": "elio", "text": "Il bosco te lo ha prestato. Non guardarlo troppo, se lo riprende con gli interessi."}], "win": [{"who": "narratore", "text": "Il fuoco ripulisce l'ultimo tronco. Sotto le radici c'è una lapide con il nome che il registro aveva cancellato."}, {"who": "elio", "text": "Era un uomo del villaggio. Mio nonno lo piangeva ancora."}, {"who": "lidia", "text": "Quindi le date sono morti passati o morti da venire? Non mi piace nessuna delle due risposte."}], "lose": [{"who": "narratore", "text": "Le radici vi chiudono il passo. Elio vi tira fuori a colpi di machete, senza parlare."}, {"who": "elio", "text": "Il bosco ci ha lasciati andare. Non succede due volte."}], "note": "Nel bosco ho visto un ricordo non mio. Sotto le radici, una lapide con il nome cancellato dal registro.", "hook": "Al ritorno un messaggero vi consegna un ordine con il sigillo di Viola: servono uomini nelle fogne, e subito."}, {"mission": "fogne_03", "chapter": 3, "title": "Sei giri sotto la città", "intro": [{"who": "narratore", "text": "Nelle fogne l'acqua scorre nera e porta un odore dolciastro di alchimia sprecata. Le paratoie si chiudono tra sei giri."}, {"who": "viola", "text": "Ispettore, la mia squadra copre la riva sinistra. Voi tenete la destra e non toccate niente."}, {"who": "eroe", "text": "E se qualcosa tocca noi?"}, {"who": "viola", "text": "Allora l'avrete violato voi, e la Legge lo scriverà. Niente di personale."}, {"who": "lidia", "text": "Che gentile. Ti segnano pure il rimprovero nel conto."}, {"who": "elio", "text": "Sei giri. Poi si chiude, e dentro non voglio restare."}], "win": [{"who": "narratore", "text": "Le paratoie calano con un colpo sordo. L'acqua si ferma e sul fondo compare un cerchio di sale e cera."}, {"who": "viola", "text": "Un rito. Qualcuno dei nostri ha dato da mangiare alle creature. Lo troverò."}, {"who": "lidia", "text": "«Dei nostri». Hai detto proprio così, Viola."}], "lose": [{"who": "narratore", "text": "Il canale deborda. Viola vi porta in salvo, ma non vi guarda in faccia."}, {"who": "viola", "text": "Rapporto: squadra ritirata. Aggiungo che la Legge non c'entra. Questa volta."}], "note": "Nelle fogne c'era un cerchio di sale e cera. Qualcuno della Gilda nutriva le creature. Viola ha promesso di trovarlo.", "hook": "Dalle miniere arriva un battito che fa tremare le travi. Dario chiede aiuto e giura che l'uomo di ferro cammina da solo."}, {"mission": "miniere_04", "chapter": 4, "title": "Il cuore della fornace", "intro": [{"who": "narratore", "text": "In fondo alla galleria la fornace brucia da anni che nessuno ha contato. Il battito viene da laggiù."}, {"who": "lidia", "text": "Dario dice che l'uomo di ferro ha il vostro stesso passo. Farne l'uso che volete."}, {"who": "silvano", "text": "Mi hanno mandato come osservatore. Dico solo che qui sotto le Leggi pesano il doppio."}, {"who": "eroe", "text": "Osservatore per conto di chi?"}, {"who": "silvano", "text": "Di chi paga la pattuglia, recluta. Tu fai il tuo lavoro, io il mio."}, {"who": "elio", "text": "Il ferro non respira. Questo respira."}], "win": [{"who": "narratore", "text": "Il Forgiato cade in ginocchio. Nel petto aperto brucia una piastra incisa con una Legge, la stessa che i Custodi pronunciano in battaglia."}, {"who": "lidia", "text": "Gli hanno scolpito una Legge nel cuore. Chi costruisce una cosa così?"}, {"who": "silvano", "text": "Non guardatela. Lasciate che la porti io alla Gilda."}, {"who": "eroe", "text": "Resta dove sta. La porta Marta."}], "lose": [{"who": "narratore", "text": "Il Forgiato vi respinge con un colpo di martello. Il calore vi segue fino all'uscita."}, {"who": "silvano", "text": "Basta. Altrimenti il rapporto lo scrivo io, e non vi piacerebbe."}], "note": "Il Forgiato aveva una Legge incisa nel petto. Silvano voleva portarla lui alla Gilda, io l'ho data a Marta.", "hook": "Marta riceve la piastra e per la prima volta ha paura: la Legge incisa è scritta con la grafia del registro."}, {"mission": "gelo_05", "chapter": 5, "title": "Il cammino dei dispersi", "intro": [{"who": "lidia", "text": "Il presidio è casa mia, o quasi. Dentro ci sono tredici persone e il ghiaccio non sta dalla loro parte."}, {"who": "narratore", "text": "Il lastrone scricchiola a ogni passo. Dietro le mura si muovono sagome troppo alte per essere guardie."}, {"who": "elio", "text": "Scorta, quindi. Meno spada, più strada."}, {"who": "marta", "text": "Uno dei superstiti ha un quaderno. Lo voglio più di quanto vorrei ammettere."}, {"who": "eroe", "text": "Più dei tredici?"}, {"who": "marta", "text": "Non provocarmi, e passa il ghiaccio senza scivolare."}], "win": [{"who": "narratore", "text": "Il superstite arriva all'uscita e consegna il quaderno con le mani blu. Dentro, calcoli di pesi e di nomi."}, {"who": "lidia", "text": "Dodici su tredici. Il tredicesimo ha fatto da ponte, e non ce lo perdoniamo in fretta."}, {"who": "marta", "text": "Ogni Legge toglie a qualcuno. Qui c'è il conto. Sapevo che esisteva."}], "lose": [{"who": "narratore", "text": "Il ghiaccio cede sotto la scorta. Lidia vi afferra e vi trascina via senza una parola."}, {"who": "lidia", "text": "Non è una colpa. È un conto. Lo pagheremo, ma non qui."}], "note": "Dodici salvi su tredici. Il quaderno dice che ogni Legge toglie qualcosa a qualcuno, e che esiste un conto.", "hook": "Marta tiene per sé una pagina del quaderno, e quella notte il camposanto orientale comincia a sollevarsi."}, {"mission": "cimitero_06", "chapter": 6, "title": "La terra dei senza nome", "intro": [{"who": "narratore", "text": "Le lapidi del settore orientale giacciono rovesciate dall'interno. Il mausoleo ha la porta spalancata."}, {"who": "viola", "text": "Zona da tenere finché le mura sono salve. Ordine della Prima Custode, e qui non si discute."}, {"who": "eroe", "text": "Hai trovato chi nutriva le creature?"}, {"who": "viola", "text": "Sì. Un uomo con la divisa della pattuglia. Il nome non lo faccio finché non ho la prova."}, {"who": "silvano", "text": "Fai pure la certa. Io tengo la sinistra."}, {"who": "elio", "text": "Chi gioca con i morti, prima o poi ci finisce in mezzo."}], "win": [{"who": "narratore", "text": "Il mausoleo resta vostro. Tra le lapidi c'è un cerchio di sale come nelle fogne, ancora tiepido."}, {"who": "viola", "text": "Era qui un'ora fa. Silvano, dove stavi?"}, {"who": "silvano", "text": "Dove mi hai messo tu, Custode. Alla sinistra."}], "lose": [{"who": "narratore", "text": "Le tombe cedono e il mausoleo si richiude alle vostre spalle. Viola ordina il ritiro con voce piatta."}, {"who": "viola", "text": "Riporto la posizione. Voi riportate tutti i vostri."}], "note": "Cerchio di sale ancora tiepido al cimitero. Viola sospetta Silvano, ma non ha prove.", "hook": "Un corvo della Gilda porta la notizia: la fortezza non risponde più, e dalle sue torri si sente cantare."}, {"mission": "fortezza_07", "chapter": 7, "title": "Le ossa del comandante", "intro": [{"who": "narratore", "text": "La fortezza ha tutte le finestre accese di una luce verdastra. Dalle torri scende un canto di voci stanche."}, {"who": "viola", "text": "Vhal è nei registri di vent'anni fa, alla voce «caduto». L'abbiamo scritto noi."}, {"who": "vhal", "text": "Scritto, sì. Ma i morti hanno più memoria dei vivi, Inquisitrice."}, {"who": "eroe", "text": "Cosa vuoi da noi?"}, {"who": "vhal", "text": "Il mio nome. Una Legge me lo tolse, e un Custode firmò."}, {"who": "lidia", "text": "La grafia del registro. Sta per diventare molto scomoda."}], "win": [{"who": "narratore", "text": "Vhal si dissolve in polvere chiara. L'ultima frase non suona come una minaccia."}, {"who": "vhal", "text": "Cercate la firma. Sta sul seggio più alto, dietro quello che voi chiamate ordine."}, {"who": "viola", "text": "Lo dice un morto. Non fidarti, e non scordarlo."}], "lose": [{"who": "narratore", "text": "Il canto vi avvolge e le gambe cedono. Viola vi ordina la ritirata senza alzare la voce."}, {"who": "viola", "text": "Rivedremo Vhal. Intanto respirate."}], "note": "Vhal è stato cancellato da una Legge firmata da un Custode. Prima di sparire ha detto: cercate la firma.", "hook": "Terenzio, erborista, ha staccato dall'altare del santuario una pietra verde che porta lo stesso segno di cui parlava Vhal."}, {"mission": "santuario_08", "chapter": 8, "title": "Fuga dal santuario", "intro": [{"who": "narratore", "text": "Le radici hanno riempito le navate. Il frammento verde pulsa sull'altare e sotto il pavimento qualcosa respira."}, {"who": "elio", "text": "Qui non si vince. Si esce."}, {"who": "silvano", "text": "Esco io per primo, l'eroe dietro di me. Ordine di Aurelia."}, {"who": "eroe", "text": "Aurelia dà ordini su di me?"}, {"who": "silvano", "text": "Dà ordini su tutto, recluta. Ora muoviti."}, {"who": "lidia", "text": "Sul frammento c'è un segno. Lo stesso del registro e della piastra del Forgiato: il sigillo di Aurelia."}], "win": [{"who": "narratore", "text": "Uscite all'aperto mentre il santuario si richiude. Il frammento verde è nelle mani dell'eroe, caldo come un pugno."}, {"who": "elio", "text": "La pietra ti ha scelto. Il bosco fa lo stesso, a volte. Non è mai un regalo."}, {"who": "lidia", "text": "Allora Aurelia firma, il Forgiato porta la Legge, e Vhal è il conto."}], "lose": [{"who": "narratore", "text": "Le radici vi trattengono. Silvano vi strappa fuori, ferito, e non spiega perché ha rischiato."}, {"who": "silvano", "text": "Niente domande. Non adesso."}], "note": "Il frammento verde ha il sigillo di Aurelia. Silvano mi ha tirato fuori ferito e non ha voluto spiegare.", "hook": "Silvano chiede di vederti sul Ponte dei Dannati: dice che ti deve una verità e che gli resta poco tempo."}, {"mission": "ponte_09", "chapter": 9, "title": "Otto giri sull'abisso", "intro": [{"who": "silvano", "text": "Il ponte regge otto giri. Poi lo faccio cadere, con voi sopra o no."}, {"who": "eroe", "text": "Perché ci hai portati qui?"}, {"who": "silvano", "text": "Perché di là c'è Nihil. E le sentinelle sono ordini di Aurelia, non suoi."}, {"who": "viola", "text": "Parla chiaro, Silvano. Ti ascolto con la mano sulla spada."}, {"who": "silvano", "text": "Le creature non le ho nutrite io. Ho solo chiuso gli occhi quando me l'hanno chiesto."}, {"who": "narratore", "text": "La gola è un taglio nero. Sul ponte i profughi stringono le coperte e non guardano giù."}], "win": [{"who": "narratore", "text": "Passa l'ultimo profugo. Silvano taglia la fune di sicurezza: il ponte regge, ma lui resta dall'altra parte."}, {"who": "silvano", "text": "Ho scelto il mio lato. Non è quello che pensate, e non è quello che temete."}, {"who": "viola", "text": "Ti ascolto ancora, Silvano. Ma non ti ho perdonato."}], "lose": [{"who": "narratore", "text": "Il ponte oscilla e si spezza a metà. Silvano vi tira su, urlando di tenere i profughi per mano."}, {"who": "silvano", "text": "Adesso o mai. Dopo questa notte non ci sarà un dopo."}], "note": "Sul ponte Silvano ha ammesso di aver chiuso gli occhi per ordine di Aurelia. Poi ha tagliato la fune ed è rimasto dall'altra parte.", "hook": "Aurelia convoca tutti al Trono: oltre le mura c'è un seggio che nessuna mappa riconosce, e Nihil vi aspetta."}, {"mission": "trono_10", "chapter": 10, "title": "L'ultima legge del nulla", "intro": [{"who": "narratore", "text": "Il Trono è di pietra grigia, senza segni di scalpello. Nihil siede con le mani sulle ginocchia, come chi aspetta un treno."}, {"who": "nihil", "text": "Siete in ritardo. Non importa. Qui nessuno ha fretta."}, {"who": "aurelia", "text": "Non ascoltatelo. Ogni sua parola è una Legge in prova."}, {"who": "nihil", "text": "Ogni Legge che avete pronunciato era mia prima, Aurelia. Me le avete tolte una alla volta."}, {"who": "eroe", "text": "È vero?"}, {"who": "aurelia", "text": "È il prezzo delle mura. Ho firmato io, e firmerei ancora."}], "win": [{"who": "narratore", "text": "Nihil si ferma. Non è sconfitto: aspetta, con le mani aperte."}, {"who": "nihil", "text": "Posso riprendermi le Leggi, e Hollowmark resta senza regole. O le lascio a voi, e pagate al mio posto."}, {"who": "eroe", "text": "Né l'una né l'altra. Il conto lo scrivo io."}, {"who": "aurelia", "text": "Hai capito più di quanto volessi."}, {"who": "viola", "text": "Spezza la firma, qui, davanti ai Custodi."}], "lose": [{"who": "narratore", "text": "Nihil chiude il pugno e le Leggi cadono tutte insieme. C'è un silenzio, poi un respiro."}, {"who": "aurelia", "text": "Ritirata. Ci resta una notte per decidere cosa siamo disposti a perdere."}], "note": "Aurelia ha firmato tutto. Nihil era il debito delle Leggi, non il nemico. Davanti ai Custodi ho scelto di scrivere io il conto.", "hook": "L'ultima pagina del registro è bianca, e Marta ha già intinto la penna."}], "epilogue": [{"who": "narratore", "text": "In primavera Hollowmark ha ancora le sue regole, ma accanto a ognuna c'è il nome di chi la pagò."}, {"who": "aurelia", "text": "Ho consegnato il sigillo. Che un altro regga il peso: io ne ho portato abbastanza."}, {"who": "viola", "text": "La Gilda ha uno statuto nuovo. Lo firmano in dieci. Nessuno firma da solo."}, {"who": "silvano", "text": "Mi hanno condannato a guardare le porte di notte. Per ora mi basta."}, {"who": "lidia", "text": "Il presidio riapre. A tavola ci sono tredici posti, e uno lo lascio vuoto."}, {"who": "nihil", "text": "Resto sul seggio. Qualcuno deve ricordare com'era prima."}, {"who": "marta", "text": "Nella pagina bianca ho scritto il tuo nome. Era giusto che qualcuno lo tenesse."}]};
const TAC_WORLD={"regions": [{"id": "hollowmark", "name": "Hollowmark", "kind": "citta", "x": 50, "y": 50, "desc": "Capitale ai piedi delle mura grigie. La Gilda assegna gli incarichi dal portone di ferro.", "links": ["bosco_nero", "cripta_vael", "borgo_senzanome", "pietrafonda", "rocca_vhal", "salnera"], "days": {"bosco_nero": 1, "cripta_vael": 1, "borgo_senzanome": 2, "pietrafonda": 1, "rocca_vhal": 2, "salnera": 2}, "mission": null, "unlockMission": null, "services": ["locanda", "emporio", "fabbro", "tempio", "gilda", "addestratore"], "danger": 1}, {"id": "bosco_nero", "name": "Bosco Torto", "kind": "bosco", "x": 50, "y": 22, "desc": "Alberi che crescono verso il basso. I guardaboschi non entrano dopo il tramonto.", "links": ["hollowmark", "miniere_brace", "santuario"], "days": {"hollowmark": 1, "miniere_brace": 2, "santuario": 3}, "mission": "bosco_02", "unlockMission": null, "services": ["locanda"], "danger": 2}, {"id": "cripta_vael", "name": "Cripta di Vael", "kind": "rovina", "x": 28, "y": 36, "desc": "Archivio funerario sepolto sotto una chiesa crollata. Dal fondo arrivano rumori.", "links": ["hollowmark", "santuario", "borgo_senzanome"], "days": {"hollowmark": 1, "santuario": 2, "borgo_senzanome": 1}, "mission": "cripta_01", "unlockMission": null, "services": [], "danger": 2}, {"id": "borgo_senzanome", "name": "Borgo Senzanome", "kind": "villaggio", "x": 12, "y": 52, "desc": "Villaggio attorno a un camposanto sventrato. Gli abitanti dormono con le porte sbarrate.", "links": ["hollowmark", "cripta_vael", "salnera"], "days": {"hollowmark": 2, "cripta_vael": 1, "salnera": 2}, "mission": "cimitero_06", "unlockMission": null, "services": ["locanda", "tempio"], "danger": 3}, {"id": "salnera", "name": "Paludi di Salnera", "kind": "palude", "x": 28, "y": 72, "desc": "Canali e paratoie logorate. Qui le fogne cittadine si aprono nel pantano.", "links": ["hollowmark", "borgo_senzanome", "rocca_vhal"], "days": {"hollowmark": 2, "borgo_senzanome": 2, "rocca_vhal": 2}, "mission": "fogne_03", "unlockMission": null, "services": ["emporio"], "danger": 3}, {"id": "rocca_vhal", "name": "Rocca di Vhal", "kind": "fortezza", "x": 50, "y": 80, "desc": "Fortezza muta di notte, piena di canti funebri. Le torri non rispondono più ai segnali.", "links": ["hollowmark", "salnera", "trono_vuoto", "ponte_dannati"], "days": {"hollowmark": 2, "salnera": 2, "trono_vuoto": 2, "ponte_dannati": 3}, "mission": "fortezza_07", "unlockMission": "cimitero_06", "services": [], "danger": 4}, {"id": "trono_vuoto", "name": "Trono Vuoto", "kind": "fortezza", "x": 50, "y": 96, "desc": "Una sala di pietra che nessuna mappa riporta. Il seggio al centro sembra aspettare.", "links": ["rocca_vhal"], "days": {"rocca_vhal": 2}, "mission": "trono_10", "unlockMission": "fortezza_07", "services": [], "danger": 5}, {"id": "santuario", "name": "Santuario Spezzato", "kind": "bosco", "x": 12, "y": 20, "desc": "Navate invase dalle radici. Un altare senza il suo frammento verde.", "links": ["bosco_nero", "cripta_vael"], "days": {"bosco_nero": 3, "cripta_vael": 2}, "mission": "santuario_08", "unlockMission": "bosco_02", "services": ["tempio"], "danger": 3}, {"id": "miniere_brace", "name": "Miniere di Brace", "kind": "miniera", "x": 74, "y": 30, "desc": "Gallerie che battono come un cuore di ferro. La fornace non si è mai spenta.", "links": ["bosco_nero", "pietrafonda", "presidio_gelo"], "days": {"bosco_nero": 2, "pietrafonda": 1, "presidio_gelo": 2}, "mission": "miniere_04", "unlockMission": null, "services": ["fabbro"], "danger": 3}, {"id": "presidio_gelo", "name": "Presidio di Gelo", "kind": "rovina", "x": 88, "y": 10, "desc": "Mura antiche chiuse nel ghiaccio. Il suolo si apre sotto i passi dei superstiti.", "links": ["miniere_brace"], "days": {"miniere_brace": 2}, "mission": "gelo_05", "unlockMission": "miniere_04", "services": [], "danger": 4}, {"id": "ponte_dannati", "name": "Ponte dei Dannati", "kind": "passo", "x": 88, "y": 62, "desc": "Unico attraversamento della gola. Una colonna di profughi aspetta di passare.", "links": ["pietrafonda", "rocca_vhal"], "days": {"pietrafonda": 1, "rocca_vhal": 3}, "mission": "ponte_09", "unlockMission": "fogne_03", "services": [], "danger": 3}, {"id": "pietrafonda", "name": "Pietrafonda", "kind": "villaggio", "x": 72, "y": 52, "desc": "Borgo di carrettieri sulla via orientale. Buona birra, prezzi onesti, voci fresche.", "links": ["hollowmark", "miniere_brace", "ponte_dannati"], "days": {"hollowmark": 1, "miniere_brace": 1, "ponte_dannati": 1}, "mission": null, "unlockMission": null, "services": ["locanda", "emporio", "addestratore"], "danger": 1}], "encounters": [{"id": "lupi_strada", "kinds": ["bosco", "villaggio", "passo"], "minDanger": 1, "title": "Lupi sulla strada", "text": "Un branco magro vi segue da un'ora. Ora si dispone ai due lati del sentiero.", "type": "battaglia", "pool": ["Dire Wolf", "Goblin"], "n": [2, 4], "win": "Il branco si disperde e la strada torna libera.", "flee": "Scappate tra i carri abbandonati, con un morso al mantello.", "effect": null}, {"id": "goblin_pedaggio", "kinds": ["villaggio", "bosco", "passo"], "minDanger": 1, "title": "Il pedaggio dei goblin", "text": "Una corda tesa tra due alberi e quattro ceffi che chiedono pedaggio con le lame in mano.", "type": "battaglia", "pool": ["Goblin", "Gnoll"], "n": [2, 4], "win": "I banditi lasciano la borsa e la corda.", "flee": "Pagate con la fretta e un paio di monete cadute.", "effect": null}, {"id": "ragni_fitta", "kinds": ["bosco", "palude"], "minDanger": 2, "title": "Tele nella fitta", "text": "Fili lucidi attraversano il sentiero. Qualcosa di grosso si muove sopra le vostre teste.", "type": "battaglia", "pool": ["Giant Spider", "Dire Wolf"], "n": [2, 3], "win": "Le tele bruciano e il sentiero si apre.", "flee": "Tagliate le corde e correte via senza guardare in alto.", "effect": null}, {"id": "gnoll_razziatori", "kinds": ["villaggio", "passo", "palude"], "minDanger": 2, "title": "Razziatori sulla via", "text": "Un gruppo di gnoll saccheggia un carro ribaltato. Vi hanno visto e ridono.", "type": "battaglia", "pool": ["Gnoll", "Orc", "Goblin"], "n": [3, 4], "win": "Il carro è salvo e il carrettiere vi ringrazia.", "flee": "Lasciate il carro e vi allontanate di corsa.", "effect": null}, {"id": "scheletri_tomba", "kinds": ["rovina", "bosco"], "minDanger": 2, "title": "Ossa che si rialzano", "text": "Tra le lapidi rotte si alzano figure di ossa con ancora indosso pezzi di armatura.", "type": "battaglia", "pool": ["Skeleton", "Wraith"], "n": [2, 4], "win": "Le ossa cadono e il silenzio ritorna.", "flee": "Superate il cancello e lo chiudete alle spalle.", "effect": null}, {"id": "spettro_nebbia", "kinds": ["rovina", "palude", "fortezza"], "minDanger": 3, "title": "Lo spettro nella nebbia", "text": "Il freddo scende di colpo. Una sagoma senza volto cammina verso di voi sull'acqua.", "type": "battaglia", "pool": ["Wraith", "Skeleton"], "n": [2, 3], "win": "Lo spettro svanisce e la nebbia si alza.", "flee": "Vi ritirate con le mani gelate e i denti stretti.", "effect": null}, {"id": "orchi_ronda", "kinds": ["fortezza", "passo", "miniera"], "minDanger": 3, "title": "Ronda di orchi", "text": "Una pattuglia di orchi blocca la strada con scudi di legno e ferro rubato.", "type": "battaglia", "pool": ["Orc", "Gnoll"], "n": [2, 4], "win": "La ronda cede e lascia armi e viveri.", "flee": "Aggirate la pattuglia lungo il fosso.", "effect": null}, {"id": "troll_ponte", "kinds": ["passo", "palude"], "minDanger": 4, "title": "Il troll del guado", "text": "Una massa di muschio e muscoli siede sul guado e non intende spostarsi.", "type": "battaglia", "pool": ["Troll", "Goblin"], "n": [2, 3], "win": "Il troll crolla e il guado è libero.", "flee": "Tornate indietro e passate più a monte, bagnati fino al petto.", "effect": null}, {"id": "cani_infernali", "kinds": ["fortezza", "miniera", "rovina"], "minDanger": 4, "title": "Cani di brace", "text": "Dalla galleria escono bestie dal pelo fumante e dagli occhi rossi.", "type": "battaglia", "pool": ["Hellhound", "Dire Wolf"], "n": [2, 3], "win": "I cani cadono e l'aria sa di bruciato.", "flee": "Vi chiudete alle spalle una porta di ferro già calda.", "effect": null}, {"id": "golem_guardiano", "kinds": ["rovina", "miniera", "fortezza"], "minDanger": 3, "title": "Il guardiano di pietra", "text": "Un colosso di pietra grigia si stacca dal muro. Obbedisce a un ordine vecchio di secoli.", "type": "battaglia", "pool": ["Stone Golem", "Skeleton"], "n": [2, 3], "win": "Il colosso si sbriciola e il passaggio è aperto.", "flee": "Uscite dal suo raggio prima che alzi il pugno.", "effect": null}, {"id": "elementale_fornace", "kinds": ["miniera", "fortezza"], "minDanger": 4, "title": "Fiamma senza focolare", "text": "Una figura di scintille esce dalla fornace e si porta dietro un fumo denso.", "type": "battaglia", "pool": ["Ember Elemental", "Hellhound"], "n": [2, 3], "win": "La fiamma si spegne e resta solo cenere calda.", "flee": "Scappate lungo la galleria con gli stracci sul viso.", "effect": null}, {"id": "basilisco_cava", "kinds": ["miniera", "rovina", "palude"], "minDanger": 4, "title": "Occhi nella cava", "text": "Statue di viandanti in posa di fuga. Il responsabile alza la testa.", "type": "battaglia", "pool": ["Basilisk", "Giant Spider"], "n": [2, 3], "win": "La creatura cade e le statue restano mute.", "flee": "Chiudete gli occhi e indietreggiate a tastoni.", "effect": null}, {"id": "cucciolo_drago", "kinds": ["passo", "fortezza", "miniera"], "minDanger": 5, "title": "Un cucciolo di drago", "text": "Dal crinale scende un giovane drago affamato e ancora più imprudente.", "type": "battaglia", "pool": ["Dragon Whelp", "Hellhound"], "n": [2, 3], "win": "Il cucciolo fugge ferito e lascia un nido vuoto.", "flee": "Vi gettate dietro un masso mentre il fuoco passa.", "effect": null}, {"id": "lich_cerimonia", "kinds": ["fortezza", "rovina"], "minDanger": 5, "title": "Cerimonia proibita", "text": "Un negromante minore recita un rito su un cerchio di ossa. Non vi aspettava.", "type": "battaglia", "pool": ["Lich", "Skeleton", "Wraith"], "n": [3, 4], "win": "Il rito si spezza e le ossa tornano immobili.", "flee": "Rompete il cerchio con un calcio e fuggite.", "effect": null}, {"id": "mimic_baule", "kinds": ["rovina", "fortezza", "miniera"], "minDanger": 3, "title": "Il baule che respira", "text": "Un forziere di ferro e legno scuro sta in mezzo al corridoio. Qualcosa lo fa pulsare.", "type": "battaglia", "pool": ["Mimic", "Goblin"], "n": [2, 3], "win": "Il baule cede e vi lascia le sue ricchezze.", "flee": "Lasciate il baule dov'è e tornate indietro.", "effect": null}, {"id": "troll_foresta", "kinds": ["bosco", "palude"], "minDanger": 3, "title": "Passi pesanti tra gli alberi", "text": "I rami si spezzano a ogni passo. Qualcosa di enorme cerca da mangiare.", "type": "battaglia", "pool": ["Troll", "Dire Wolf"], "n": [2, 3], "win": "Il gigante cade e il bosco riprende fiato.", "flee": "Ve la date a gambe lungo il torrente.", "effect": null}, {"id": "orchi_villaggio", "kinds": ["villaggio", "citta"], "minDanger": 2, "title": "Assalto al fienile", "text": "Orchi e gnoll hanno dato fuoco a un fienile. I contadini urlano dai tetti vicini.", "type": "battaglia", "pool": ["Orc", "Gnoll", "Goblin"], "n": [3, 4], "win": "Il fuoco è spento e il villaggio vi offre da bere.", "flee": "Lasciate i contadini ai loro mastini e tornate sulla strada.", "effect": null}, {"id": "spettri_gelo", "kinds": ["rovina", "passo"], "minDanger": 4, "title": "Sussurri nel gelo", "text": "Tra le mura ghiacciate vagano ombre di soldati. Le loro lance lasciano brina.", "type": "battaglia", "pool": ["Wraith", "Skeleton", "Stone Golem"], "n": [3, 4], "win": "Il gelo si ritira e le ombre si dissolvono.", "flee": "Uscite dal presidio con le dita intorpidite.", "effect": null}, {"id": "viandante_ferito", "kinds": ["bosco", "villaggio", "passo", "citta"], "minDanger": 1, "title": "Viandante ferito", "text": "Un mercante giace a bordo strada con una gamba rotta. Vi chiede aiuto e promette di sdebitarsi.", "type": "evento", "effect": {"gold": 30, "hpPct": 0, "item": null}}, {"id": "fonte_pulita", "kinds": ["bosco", "palude", "passo"], "minDanger": 1, "title": "La fonte limpida", "text": "Una sorgente fredda e chiara tra i sassi. Bevete e vi riposate un momento.", "type": "evento", "effect": {"gold": 0, "hpPct": 15, "item": null}}, {"id": "erborista_errante", "kinds": ["bosco", "villaggio", "palude"], "minDanger": 1, "title": "L'erborista errante", "text": "Una donna con un cesto di foglie vi regala un mazzetto, in cambio di una storia.", "type": "evento", "effect": {"gold": 0, "hpPct": 0, "item": "erba"}}, {"id": "ladro_notte", "kinds": ["villaggio", "citta", "passo"], "minDanger": 2, "title": "Mano leggera", "text": "Al campo, un borseggiatore vi alleggerisce la cintura prima che qualcuno lo noti.", "type": "evento", "effect": {"gold": -30, "hpPct": 0, "item": null}}, {"id": "forziere_dimenticato", "kinds": ["rovina", "miniera", "fortezza"], "minDanger": 2, "title": "Forziere dimenticato", "text": "Sotto un cumulo di assi trovate una cassetta ancora chiusa. Dentro ci sono monete e una fiala.", "type": "evento", "effect": {"gold": 45, "hpPct": 0, "item": "pozione"}}, {"id": "trappola_sentiero", "kinds": ["bosco", "rovina", "miniera"], "minDanger": 2, "title": "Trappola sul sentiero", "text": "Un laccio nascosto vi fa inciampare. Niente di grave, ma ci si fa male.", "type": "evento", "effect": {"gold": 0, "hpPct": -15, "item": null}}, {"id": "pellegrini_cantori", "kinds": ["villaggio", "citta", "passo"], "minDanger": 1, "title": "Pellegrini cantori", "text": "Un gruppo di pellegrini vi invita al fuoco. Mangiate, cantate e ripartite più leggeri.", "type": "evento", "effect": {"gold": 0, "hpPct": 20, "item": null}}, {"id": "nebbia_cattiva", "kinds": ["palude", "rovina", "fortezza"], "minDanger": 3, "title": "Nebbia cattiva", "text": "Una foschia vi entra nei polmoni. Per ore camminate come in sogno e perdete tempo e forze.", "type": "evento", "effect": {"gold": 0, "hpPct": -20, "item": null}}, {"id": "gabelliere_onesto", "kinds": ["citta", "villaggio", "passo"], "minDanger": 1, "title": "Il gabelliere onesto", "text": "Un gabelliere vi ferma, controlla i documenti e vi dà un compenso per aver scortato un carro.", "type": "evento", "effect": {"gold": 55, "hpPct": 0, "item": null}}, {"id": "altare_rotto", "kinds": ["rovina", "bosco", "fortezza"], "minDanger": 3, "title": "Altare rotto", "text": "Sulle pietre scheggiate di un piccolo altare sono rimaste offerte antiche. Le raccogliete con rispetto.", "type": "evento", "effect": {"gold": 20, "hpPct": 10, "item": "erba"}}], "travelText": ["Il sentiero si stringe e il vento porta odore di pioggia.", "Un corvo vi accompagna per un tratto, poi sparisce.", "Le ruote del carro cigolano; nessuno parla.", "Al tramonto il cielo diventa color rame.", "Incrociate un carretto di sale diretto a Hollowmark.", "Fango fino alle caviglie, ma la strada tiene.", "Un cane randagio vi segue per un'ora e poi si stanca.", "La nebbia sale dai fossi e copre le pietre miliari.", "Un pastore vi indica la scorciatoia con il bastone.", "La notte è fredda: il fuoco dura poco.", "Campane lontane, forse un funerale, forse una festa.", "Il sole sbuca tra le nuvole e la strada asciuga."], "shops": {"emporio": [{"name": "pozione", "price": 50}, {"name": "erba curativa", "price": 20}, {"name": "corda e rampino", "price": 15}, {"name": "torcia", "price": 10}, {"name": "razione da viaggio", "price": 25}, {"name": "antidoto", "price": 60}], "fabbro": [{"name": "spada di ferro", "price": 120}, {"name": "scudo di quercia", "price": 90}, {"name": "armatura di cuoio", "price": 150}, {"name": "arco corto", "price": 100}, {"name": "affilatura", "price": 30}, {"name": "elmo rinforzato", "price": 180}], "tempio": [{"name": "benedizione", "price": 40}, {"name": "pozione maggiore", "price": 140}, {"name": "acqua santa", "price": 70}, {"name": "amuleto di luce", "price": 220}, {"name": "rimozione maledizione", "price": 300}, {"name": "reliquia minore", "price": 250}]}};
const TAC_CAMP_BY={}; TAC_CAMP.chapters.forEach(c=>{ TAC_CAMP_BY[c.mission]=c; });
function tacChapterOf(mid){ return TAC_CAMP_BY[mid]||null; }
function tacRegion(id){ return TAC_WORLD.regions.find(r=>r.id===id)||null; }
function tacWorldInit(tm){ if(!tm.world||typeof tm.world!=="object") tm.world={}; const w=tm.world; if(!w.loc||!tacRegion(w.loc)) w.loc="hollowmark"; if(typeof w.day!=="number") w.day=0; if(typeof w.tick!=="number") w.tick=(w.day|0)*4+1; w.day=Math.floor(w.tick/4); if(typeof w.enc!=="number") w.enc=0; if(!tm.camp||typeof tm.camp!=="object") tm.camp={}; if(!tm.camp.seen) tm.camp.seen={}; return w; }
function tacRegionOpen(tm,r){ return !r.unlockMission||!!(tm&&tm.cleared&&tm.cleared[r.unlockMission]); }
function tacTravelOptions(tm){ const w=tacWorldInit(tm), cur=tacRegion(w.loc); return cur.links.map(id=>{ const r=tacRegion(id); return r?{id,region:r,days:(cur.days&&cur.days[id])||1,open:tacRegionOpen(tm,r)}:null; }).filter(Boolean); }
function tacRollEncounter(rng,region,ctx){ ctx=ctx||{}; let p=0.3+0.09*(region?region.danger:1); if(ctx.phase===3) p+=0.12; else if(ctx.phase===2) p+=0.04; if(ctx.weather==="nebbia") p+=0.06; else if(ctx.weather==="tempesta") p-=0.08; else if(ctx.weather==="pioggia") p-=0.04; p=Math.max(0.15,Math.min(0.85,p)); if(!region||rng()>p) return null;
  const pool=TAC_WORLD.encounters.filter(e=>e.kinds.indexOf(region.kind)>=0&&e.minDanger<=region.danger); if(!pool.length) return null;
  const dark=["Wraith","Skeleton","Lich","Hellhound","Dire Wolf"], wts=pool.map(e=>1+(ctx.season?tacHabitatBonus(ctx.season,e.pool):0)+((ctx.phase===3&&e.type==="battaglia"&&(e.pool||[]).some(n=>dark.indexOf(n)>=0))?2:0)), tot=wts.reduce((a,b)=>a+b,0); let r=rng()*tot; for(let i=0;i<pool.length;i++){ r-=wts[i]; if(r<0) return pool[i]; } return pool[0]; }

/* ---------- 1.6.0: scene di campo, diario, commissioni ---------- */
const TAC_SCENES={"scenes": [{"id": "marta_minestra", "after": null, "before": "fogne_03", "region": ["hollowmark"], "title": "Minestra e inchiostro", "lines": [{"who": "narratore", "text": "Marta ha spostato i registri per fare posto a due scodelle. L'inchiostro le macchia comunque le dita."}, {"who": "marta", "text": "Mangia finché è calda. I morti aspettano, la minestra no."}, {"who": "eroe", "text": "Non mangi anche tu?"}, {"who": "marta", "text": "Io scrivo. A mangiare ci penso dopo, di solito troppo tardi."}, {"who": "narratore", "text": "La minestra è di orzo e porri, e sa di casa."}], "effect": {"hpPct": 8, "gold": 0}}, {"id": "marta_occhiali", "after": null, "before": "miniere_04", "region": ["hollowmark"], "title": "Gli occhiali con lo spago", "lines": [{"who": "eroe", "text": "Quello spago sugli occhiali è nuovo."}, {"who": "marta", "text": "Le stanghette si sono spezzate nella cripta, l'anno che sparì il mio predecessore."}, {"who": "marta", "text": "Gli archivisti non spariscono. Vengono cancellati con cura, e lui aveva una bella grafia."}, {"who": "eroe", "text": "Pensi sia stato un Custode?"}, {"who": "marta", "text": "Penso che chi cancella debba saper scrivere. Non dirlo in giro."}], "effect": null}, {"id": "marta_data", "after": "cripta_01", "before": "fogne_03", "region": ["hollowmark"], "title": "La data che manca", "lines": [{"who": "marta", "text": "Ti faccio vedere una cosa. Terza colonna, quarta riga."}, {"who": "narratore", "text": "Accanto a un nome cancellato c'è una data. L'inchiostro è più fresco di tutto il resto della pagina."}, {"who": "eroe", "text": "Questa è di quest'anno."}, {"who": "marta", "text": "E non è ancora arrivata. Qualcuno scrive in anticipo, ragazzo."}, {"who": "marta", "text": "Dormici sopra. Io non ci riesco da una settimana."}], "effect": null}, {"id": "marta_tazza", "after": "miniere_04", "before": null, "region": ["hollowmark"], "title": "Il tè che si fredda", "lines": [{"who": "narratore", "text": "Marta tiene la piastra del Forgiato sul tavolo, coperta da un panno. Il tè accanto è ormai freddo."}, {"who": "marta", "text": "La grafia è la stessa del registro. Ho controllato tre volte, come i bambini che sperano di sbagliare."}, {"who": "eroe", "text": "Allora è un Custode solo."}, {"who": "marta", "text": "Uno solo, oppure uno che li comanda tutti. Bevi, il tè è ancora buono."}, {"who": "narratore", "text": "Il tè è amaro e ormai gelato. Nessuno dei due lo dice."}], "effect": null}, {"id": "marta_pagina", "after": "gelo_05", "before": null, "region": ["hollowmark"], "title": "La pagina tenuta da parte", "lines": [{"who": "marta", "text": "Il quaderno del superstite parla di un conto. Ogni Legge toglie qualcosa a qualcuno."}, {"who": "eroe", "text": "Toglie cosa?"}, {"who": "marta", "text": "Anni, ricordi, un nome ogni tanto. Non so ancora chi riscuota."}, {"who": "marta", "text": "Una pagina l'ho tenuta per me. Domani te la leggo, se non cambio idea."}, {"who": "narratore", "text": "Marta sistema gli occhiali e si rimette a scrivere, più piano del solito."}], "effect": null}, {"id": "marta_penna", "after": "ponte_09", "before": null, "region": ["hollowmark"], "title": "Una penna nuova", "lines": [{"who": "narratore", "text": "Sul tavolo di Marta c'è una penna mai usata, con il pennino ancora lucido."}, {"who": "marta", "text": "L'ho comprata io, con i miei soldi. Quelle della Gilda hanno l'inchiostro che sbiadisce."}, {"who": "eroe", "text": "Per cosa serve?"}, {"who": "marta", "text": "Per l'ultima pagina. Qualcuno dovrà pur scriverla, e non voglio sia chi ha scritto le altre."}, {"who": "marta", "text": "Torna intero. Ho già troppi nomi da non cancellare."}], "effect": null}, {"id": "elio_porta", "after": null, "before": "gelo_05", "region": ["bosco_nero", "hollowmark"], "title": "La porta e la brace", "lines": [{"who": "narratore", "text": "Elio ha acceso un piccolo fuoco accanto alla porta della locanda e non vuole entrare."}, {"who": "elio", "text": "Dentro c'è troppo tetto."}, {"who": "eroe", "text": "Trent'anni nel bosco, e adesso soffri il soffitto."}, {"who": "elio", "text": "Non lo soffro. Lo guardo, e mi chiedo chi lo regge."}, {"who": "elio", "text": "Siediti. La brace è buona, la legna l'ho scelta io."}], "effect": {"hpPct": 6, "gold": 0}}, {"id": "elio_radici", "after": "bosco_02", "before": null, "region": ["bosco_nero", "hollowmark"], "title": "Cosa dicono le radici", "lines": [{"who": "elio", "text": "Mio nonno sosteneva che le radici ascoltano. Io lo prendevo per vecchio."}, {"who": "eroe", "text": "E adesso?"}, {"who": "elio", "text": "Adesso ho smesso di parlare ad alta voce, di notte."}, {"who": "elio", "text": "Se ti presta un ricordo, lascialo stare. Un ricordo preso in prestito si ripaga caro."}, {"who": "narratore", "text": "Elio affila il machete, piano, senza guardare la lama."}], "effect": null}, {"id": "elio_cena", "after": "fogne_03", "before": null, "region": ["hollowmark", "pietrafonda", "borgo_senzanome"], "title": "Pane e cacciagione", "lines": [{"who": "narratore", "text": "Elio ha portato una lepre dal bosco. La cuoca lo guarda come un debito da riscuotere."}, {"who": "elio", "text": "Metà a lei, metà a noi. Il bosco non regala, ma io sì."}, {"who": "eroe", "text": "Non è un po' strano fare l'oste di sé stesso?"}, {"who": "elio", "text": "Strano è mangiare solo. Siediti, la lepre non aspetta."}, {"who": "narratore", "text": "Mangiano in silenzio, e per una volta nessuno guarda la porta."}], "effect": {"hpPct": 10, "gold": 0}}, {"id": "elio_nonno", "after": "cimitero_06", "before": null, "region": ["hollowmark", "borgo_senzanome", "bosco_nero"], "title": "Il nome sulla lapide", "lines": [{"who": "elio", "text": "La lapide sotto le radici. Mio nonno piangeva quell'uomo e non sapeva perché."}, {"who": "eroe", "text": "Non lo ricordava?"}, {"who": "elio", "text": "Ricordava il dolore, non la faccia. Come un dente che manca da sempre."}, {"who": "elio", "text": "Se un giorno sparisco dai registri, ripetimi il nome ogni tanto."}, {"who": "eroe", "text": "Elio, lo faccio già."}], "effect": null}, {"id": "lidia_carte", "after": "bosco_02", "before": null, "region": ["hollowmark", "bosco_nero", "pietrafonda"], "title": "Tre carte e un bluff", "lines": [{"who": "lidia", "text": "Si gioca a briscola. Chi perde paga la prossima birra, e chi bara paga doppio."}, {"who": "eroe", "text": "Tu hai già una carta nella sciarpa."}, {"who": "lidia", "text": "Non è nella sciarpa. È nella manica, che è più elegante."}, {"who": "lidia", "text": "Scherzo. Ma tu ti sei toccato il mento: quando bluffi lo fai sempre."}], "effect": {"hpPct": 0, "gold": 10}}, {"id": "lidia_sciarpa", "after": "fogne_03", "before": null, "region": ["hollowmark", "pietrafonda", "borgo_senzanome"], "title": "La sciarpa rossa", "lines": [{"who": "eroe", "text": "La sciarpa ha un bordo cucito a mano."}, {"who": "lidia", "text": "Era di mia zia. Ne ha fatte due, una per me, una per il gelo."}, {"who": "lidia", "text": "Non parlo mai di lei. Quando lo faccio, dammi pure un colpo sulla spalla."}, {"who": "eroe", "text": "Non lo faccio."}, {"who": "lidia", "text": "Bravo. Allora ordina da bere e cambia discorso."}], "effect": null}, {"id": "lidia_scorciatoia", "after": "miniere_04", "before": null, "region": ["hollowmark", "pietrafonda"], "title": "La scorciatoia che non c'è", "lines": [{"who": "narratore", "text": "Lidia disegna con un dito nel vino versato la strada per il presidio."}, {"who": "lidia", "text": "Qui il sentiero, qui la rupe. Se mi dici che c'è una scorciatoia, ti chiedo chi te l'ha venduta."}, {"who": "eroe", "text": "Io non ho detto niente."}, {"who": "lidia", "text": "Appunto. Meglio così. Le scuse mi stancano più della salita."}], "effect": null}, {"id": "lidia_gelo", "after": "gelo_05", "before": null, "region": ["hollowmark", "borgo_senzanome", "pietrafonda"], "title": "Dodici su tredici", "lines": [{"who": "lidia", "text": "Dodici salvi su tredici. Dovrei essere contenta, no?"}, {"who": "eroe", "text": "Chi era il tredicesimo?"}, {"who": "lidia", "text": "Uno che non conoscevo. Per questo continuo a pensarci."}, {"who": "lidia", "text": "Domani sto bene, promesso. Stasera lasciami la sciarpa sul viso e il bicchiere pieno."}], "effect": null}, {"id": "viola_scrittura", "after": "fogne_03", "before": "fortezza_07", "region": ["hollowmark", "pietrafonda"], "title": "Il rapporto della sera", "lines": [{"who": "narratore", "text": "Viola scrive il rapporto alla luce di una sola candela, la schiena dritta anche seduta."}, {"who": "viola", "text": "Non guardarmi scrivere. Ogni parola che metto qui qualcuno la leggerà."}, {"who": "eroe", "text": "Anche quelle che ometti?"}, {"who": "viola", "text": "Soprattutto quelle. Sono il vero rapporto."}, {"who": "viola", "text": "Mangia. Un ispettore che sviene non è un testimone affidabile."}], "effect": {"hpPct": 4, "gold": 0}}, {"id": "viola_armatura", "after": "cimitero_06", "before": null, "region": ["borgo_senzanome", "hollowmark"], "title": "Lo specchio nero", "lines": [{"who": "narratore", "text": "Viola lucida l'armatura con uno straccio di lana, un pezzo alla volta, senza fretta."}, {"who": "viola", "text": "Lo specchio serve a controllare che nessuno mi sia alle spalle."}, {"who": "eroe", "text": "Ti fidi di me?"}, {"who": "viola", "text": "Mi fido del tuo riflesso, per ora. Quello almeno non mente."}, {"who": "viola", "text": "Ho giurato sulle Leggi. Se mi sbagliano, cercherò chi le ha scritte."}], "effect": null}, {"id": "viola_vhal", "after": "fortezza_07", "before": null, "region": ["hollowmark", "borgo_senzanome", "pietrafonda"], "title": "Alla voce «caduto»", "lines": [{"who": "viola", "text": "Ho riletto il registro di vent'anni fa. Vhal c'è, ed è scritto «caduto»."}, {"who": "eroe", "text": "Cancellato da una Legge firmata."}, {"who": "viola", "text": "Lo so. L'inchiostro è il nostro."}, {"who": "viola", "text": "Non chiedermi di essere gentile stanotte. Posso solo non essere sbagliata."}], "effect": {"hpPct": 0, "gold": 20}}, {"id": "silvano_dado", "after": "miniere_04", "before": "ponte_09", "region": ["hollowmark", "pietrafonda", "borgo_senzanome"], "title": "Il dado e la cicatrice", "lines": [{"who": "silvano", "text": "Gioco un dado ogni sera. Pari racconto una cosa, dispari ne taccio una."}, {"who": "eroe", "text": "E stasera?"}, {"who": "narratore", "text": "Il dado rotola e si ferma su un tre. Silvano sorride e finisce il vino."}, {"who": "silvano", "text": "Dispari. Ma ti dico che chi comanda raramente è chi firma."}], "effect": null}, {"id": "silvano_mantello", "after": "cimitero_06", "before": "ponte_09", "region": ["hollowmark", "borgo_senzanome"], "title": "Il mantello sporco", "lines": [{"who": "eroe", "text": "Hai il mantello coperto di sale."}, {"who": "silvano", "text": "Sale della palude. Ho fatto un giro di ronda in un posto dove non dovevo."}, {"who": "silvano", "text": "Se qualcuno ti chiede dove ero, io ero qui a bere. Lo giuri?"}, {"who": "eroe", "text": "Dipende da chi lo chiede."}, {"who": "silvano", "text": "Giusto. Mi fido di più di chi non giura subito."}], "effect": null}, {"id": "silvano_ferita", "after": "santuario_08", "before": "ponte_09", "region": ["hollowmark", "pietrafonda", "borgo_senzanome"], "title": "Una fasciatura storta", "lines": [{"who": "narratore", "text": "Silvano si fascia la spalla da solo, male, con una benda macchiata."}, {"who": "silvano", "text": "Non guardare. Ti ho tirato fuori io, ma non chiedermi perché."}, {"who": "eroe", "text": "Ordine di Aurelia?"}, {"who": "silvano", "text": "Diciamo che ho scelto l'ordine che mi faceva dormire meglio."}, {"who": "silvano", "text": "Domani ti dico una cosa. Se arrivo a domani."}], "effect": {"hpPct": 3, "gold": 0}}, {"id": "aurelia_the", "after": "miniere_04", "before": null, "region": ["hollowmark"], "title": "Tè con la Prima Custode", "lines": [{"who": "narratore", "text": "Aurelia riceve in una sala con una sola finestra. La tazza davanti a lei è di porcellana sottile."}, {"who": "aurelia", "text": "Hai fatto bene a portare la piastra a Marta. Gli archivisti conservano meglio di noi."}, {"who": "eroe", "text": "Sapete che grafia c'è sopra?"}, {"who": "aurelia", "text": "So che le Leggi hanno un prezzo. Tutti lo hanno sempre saputo, anche se nessuno lo dice."}, {"who": "aurelia", "text": "Bevi, prima che il tè si freddi. Poi tornerai al lavoro."}], "effect": {"hpPct": 0, "gold": 20}}, {"id": "aurelia_sigillo", "after": "santuario_08", "before": "trono_10", "region": ["hollowmark"], "title": "Il sigillo d'argento", "lines": [{"who": "aurelia", "text": "Hai visto il frammento. Il mio sigillo sopra, vero?"}, {"who": "eroe", "text": "Sì."}, {"who": "aurelia", "text": "L'ho posato io, trent'anni fa, quando la città aveva ancora una scelta."}, {"who": "aurelia", "text": "Non ti chiedo di capire. Ti chiedo di arrivare al Trono, e di ascoltare prima di giudicare."}], "effect": null}, {"id": "elio_lidia_carte", "after": "gelo_05", "before": null, "region": ["hollowmark", "pietrafonda", "borgo_senzanome"], "title": "Scala quaranta", "lines": [{"who": "lidia", "text": "Elio, hai una faccia da poker che sembra un tronco."}, {"who": "elio", "text": "Il bosco insegna a non muovere i muscoli."}, {"who": "lidia", "text": "Allora spiegami perché sorridi con il gioco in mano."}, {"who": "elio", "text": "Perché stasera vinco io."}, {"who": "narratore", "text": "Elio cala la scala e Lidia scoppia a ridere, con le carte ancora in mano."}], "effect": {"hpPct": 4, "gold": 0}}, {"id": "lidia_viola_canto", "after": "fortezza_07", "before": null, "region": ["hollowmark", "borgo_senzanome", "pietrafonda"], "title": "Il canto dalle torri", "lines": [{"who": "lidia", "text": "Dalla fortezza arriva ancora quel canto. Lo conosco, lo cantava mia nonna."}, {"who": "viola", "text": "È una litania funebre. La Gilda la cancellò dai riti vent'anni fa."}, {"who": "lidia", "text": "Mia nonna non lo sapeva. Lo cantava lo stesso."}, {"who": "viola", "text": "Intonalo piano. Io non lo canto, ma lo ricordo."}, {"who": "narratore", "text": "Lidia canta a bassa voce, e Viola resta a guardare il fuoco senza dire altro."}], "effect": {"hpPct": 6, "gold": 0}}], "diary": [{"mission": "cripta_01", "text": "Il registro è mio. Nomi cancellati a mano da un Custode. Marta mi ha chiesto di tacere, e ho taciuto, anche se il registro pesa più del suo peso."}, {"mission": "bosco_02", "text": "Il bosco mi ha prestato un ricordo che non era mio. Sotto le radici ho trovato la lapide di un uomo che nessuno ricorda più. Elio non ha detto niente."}, {"mission": "fogne_03", "text": "Un cerchio di sale e cera sul fondo della fogna. Qualcuno della Gilda dava da mangiare alle creature. Viola dice che lo troverà, e le credo."}, {"mission": "miniere_04", "text": "Il Forgiato aveva una Legge incisa nel petto. Silvano la voleva per sé. L'ho data a Marta, che l'ha guardata a lungo senza parlare."}, {"mission": "gelo_05", "text": "Dodici salvi su tredici. Nel quaderno di un superstite si parla di un conto: ogni Legge toglie qualcosa. Marta si è tenuta una pagina."}, {"mission": "cimitero_06", "text": "Cerchio di sale ancora tiepido, tra le lapidi rovesciate. Viola sospetta Silvano ma non ha prove. Io ho smesso di fingere di non sospettare."}, {"mission": "fortezza_07", "text": "Vhal è stato cancellato da una Legge firmata. Prima di svanire ha detto di cercare la firma. Viola non ha ribattuto, e non è da lei."}, {"mission": "santuario_08", "text": "Sul frammento verde c'è il sigillo di Aurelia. Silvano mi ha portato fuori ferito e non ha voluto spiegare. Non so ancora se ringraziarlo."}, {"mission": "ponte_09", "text": "Silvano ha ammesso di aver chiuso gli occhi per ordine di Aurelia, poi ha tagliato la fune. Resta dall'altra parte, e io non so dargli torto."}, {"mission": "trono_10", "text": "Aurelia ha firmato tutto, e Nihil era il debito, non il nemico. Davanti ai Custodi ho scelto di scrivere io il conto. Marta ha già la penna."}]};
const TAC_COMM={"commissions": [{"id": "topi_granaio", "region": "hollowmark", "title": "Topi grossi come cani", "client": "Berto, fornaio del Vicolo Basso", "brief": "Qualcosa è entrato nel granaio comunale dalle fogne. Berto ha già perso due sacchi e un garzone: vuole la cantina libera prima dell'alba.", "minChapter": 0, "pool": ["Goblin", "Dire Wolf"], "n": [2, 3], "elite": false, "law": null, "rewardGold": 45, "rewardRep": 2, "done": "Il granaio torna silenzioso. Berto vi lascia una pagnotta calda e non vi chiede il prezzo del pane."}, {"id": "lettere_gilda", "region": "hollowmark", "title": "Lettere che non arrivano", "client": "Marta, archivista della Gilda", "brief": "Tre corrieri non sono rientrati dal portone nord. Marta vuole le lettere sigillate che portavano, intatte.", "minChapter": 1, "pool": ["Skeleton", "Goblin"], "n": [3, 4], "elite": false, "law": "no_luce", "rewardGold": 80, "rewardRep": 3, "done": "Le lettere sono nello zaino di un corriere. Marta le conta due volte e ne trattiene una senza dirvi perché."}, {"id": "vigilia_mura", "region": "hollowmark", "title": "Vigilia sulle mura grigie", "client": "Silvano, comandante di pattuglia", "brief": "La pattuglia è a corto di uomini e qualcosa scala le mura la notte. Silvano non vuole domande, solo teste.", "minChapter": 2, "pool": ["Gnoll", "Orc"], "n": [3, 4], "elite": true, "law": null, "rewardGold": 120, "rewardRep": 4, "done": "La scalata finisce all'alba. Silvano paga in fretta e guarda altrove, come se sapesse già chi l'ha mandato."}, {"id": "birra_carrettieri", "region": "pietrafonda", "title": "Birra in pericolo", "client": "Nonna Ghita, locandiera", "brief": "Un branco ha preso il magazzino dietro la locanda. Ghita giura che le botti valgono più della sua vita, e le sue botti valgono parecchio.", "minChapter": 0, "pool": ["Dire Wolf", "Goblin"], "n": [2, 4], "elite": false, "law": null, "rewardGold": 50, "rewardRep": 2, "done": "Le botti sono salve. Ghita vi riempie i boccali per una settimana e racconta a tutti chi l'ha salvata."}, {"id": "carro_ribaltato", "region": "pietrafonda", "title": "Il carro sulla via orientale", "client": "Tonio, capo carrettiere", "brief": "Un carro di ferro grezzo è rimasto fermo oltre la curva. Tonio paga per liberare la strada prima che i dazieri se ne accorgano.", "minChapter": 1, "pool": ["Orc", "Gnoll"], "n": [3, 4], "elite": false, "law": "nessuna_spinta", "rewardGold": 70, "rewardRep": 3, "done": "Il carro riparte con una ruota nuova. Tonio vi stringe la mano con la presa di chi trasporta pietre."}, {"id": "legna_storta", "region": "bosco_nero", "title": "Legna dagli alberi storti", "client": "Elio, guardaboschi", "brief": "Un taglialegna è entrato nel Bosco Torto dopo il tramonto. Elio ha trovato solo l'ascia, e la vuole indietro con il suo padrone.", "minChapter": 0, "pool": ["Dire Wolf", "Giant Spider"], "n": [2, 3], "elite": false, "law": null, "rewardGold": 55, "rewardRep": 3, "done": "Il taglialegna è vivo, spaventato e senza voce per un giorno. Elio gli rende l'ascia senza commenti."}, {"id": "ragnatele_alte", "region": "bosco_nero", "title": "Fili tra i rami", "client": "Ilse, raccoglitrice di erbe", "brief": "Reti bianche sbarrano il sentiero dei funghi. Ilse deve raggiungere la radura entro il novilunio, o l'inverno sarà lungo.", "minChapter": 1, "pool": ["Giant Spider", "Goblin"], "n": [2, 4], "elite": false, "law": "no_fiamma", "rewardGold": 75, "rewardRep": 3, "done": "Le reti cadono una dopo l'altra. Ilse raccoglie in silenzio, poi vi lascia un sacchetto di radici che odorano di rame."}, {"id": "custode_radura", "region": "bosco_nero", "title": "Il custode della radura", "client": "Tarsio, vecchio carbonaio", "brief": "Qualcosa di grosso dorme nella carbonaia abbandonata e ha preso a rubare le capre. Tarsio vuole sapere cos'è, preferibilmente da morto.", "minChapter": 2, "pool": ["Troll", "Dire Wolf"], "n": [2, 3], "elite": true, "law": null, "rewardGold": 130, "rewardRep": 5, "done": "La carbonaia è vuota e annerita. Tarsio sposta le capre rimaste e promette di non tagliare più verso est."}, {"id": "sacchi_funebri", "region": "cripta_vael", "title": "Il sacrestano e i suoi morti", "client": "Fra' Odo, sacrestano", "brief": "Alcune bare nell'ala bassa si sono aperte dall'interno. Fra' Odo vuole che si richiudano, in un modo o nell'altro.", "minChapter": 0, "pool": ["Skeleton", "Goblin"], "n": [2, 3], "elite": false, "law": "nessuna_magia", "rewardGold": 60, "rewardRep": 3, "done": "L'ala bassa tace. Fra' Odo posa una candela nuova e dice una preghiera che non ricorda più per intero."}, {"id": "archivio_umido", "region": "cripta_vael", "title": "Pergamene nel salnitro", "client": "Marta, archivista della Gilda", "brief": "Dieci rotoli sono rimasti sullo scaffale più basso della cripta. Marta ne vuole almeno sei, asciutti, senza che bruci nulla.", "minChapter": 1, "pool": ["Skeleton", "Wraith"], "n": [2, 4], "elite": false, "law": "no_fiamma", "rewardGold": 90, "rewardRep": 4, "done": "Sei rotoli, due già illeggibili. Marta li spiega sul tavolo con cura e vi chiede di non parlarne con nessuno."}, {"id": "ossario_chiuso", "region": "cripta_vael", "title": "Ossario sigillato", "client": "Viola, inquisitrice", "brief": "Una porta dell'ossario è stata forzata da dentro. Viola vuole sapere cosa è uscito e cosa è rimasto, senza testimoni.", "minChapter": 2, "pool": ["Wraith", "Skeleton", "Stone Golem"], "n": [3, 4], "elite": false, "law": "no_luce", "rewardGold": 140, "rewardRep": 5, "done": "Ciò che è rimasto non si muoverà più. Viola annota qualcosa e non vi dice se la porta sarà murata."}, {"id": "camposanto_scavi", "region": "borgo_senzanome", "title": "Tombe aperte di notte", "client": "Pina, vedova del borgo", "brief": "Qualcuno scava il camposanto ogni notte e le tombe restano vuote. Pina vuole il marito dove l'ha lasciato.", "minChapter": 2, "pool": ["Skeleton", "Gnoll"], "n": [3, 4], "elite": false, "law": null, "rewardGold": 100, "rewardRep": 4, "done": "Le tombe sono richiuse. Pina porta fiori e una zappa, e non vi permette di aiutarla."}, {"id": "porte_sbarrate", "region": "borgo_senzanome", "title": "Porte sbarrate", "client": "Gedeone, oste del borgo", "brief": "Gli abitanti non escono più dopo cena e la locanda è vuota. Gedeone paga chi ripulisce la piazza dai visitatori notturni.", "minChapter": 3, "pool": ["Hellhound", "Gnoll"], "n": [2, 4], "elite": false, "law": null, "rewardGold": 150, "rewardRep": 5, "done": "La piazza si svuota di ombre. Per la prima volta in un mese qualcuno apre una porta e vi saluta."}, {"id": "campana_muta", "region": "borgo_senzanome", "title": "La campana che suona da sola", "client": "Fra' Odo, sacrestano", "brief": "Ogni notte suona la campana del camposanto e nessuno è sul campanile. Fra' Odo la vuole zitta, senza spezzare il bronzo.", "minChapter": 3, "pool": ["Wraith", "Skeleton"], "n": [3, 4], "elite": true, "law": "no_luce", "rewardGold": 160, "rewardRep": 6, "done": "La campana tace e il bronzo è intero. Fra' Odo la accarezza con due dita, come si fa con un animale."}, {"id": "chiusa_rotta", "region": "salnera", "title": "Chiusa a metà", "client": "Nerio, custode dei canali", "brief": "Una paratoia ha ceduto e il fango sale verso i campi. Nerio non può ripararla finché qualcosa la tiene occupata dall'interno.", "minChapter": 3, "pool": ["Giant Spider", "Basilisk"], "n": [2, 3], "elite": false, "law": null, "rewardGold": 170, "rewardRep": 5, "done": "La paratoia è libera e Nerio la richiude con una catena nuova. L'acqua ricomincia a scendere dove deve."}, {"id": "anguille_nere", "region": "salnera", "title": "Anguille e altri ospiti", "client": "Rosa, pescatrice di palude", "brief": "Le reti tornano a pezzi e due barche non sono rientrate. Rosa vuole sapere cosa vive sotto la torba e pagare per cacciarlo.", "minChapter": 4, "pool": ["Basilisk", "Gnoll"], "n": [2, 4], "elite": false, "law": "no_elementi", "rewardGold": 190, "rewardRep": 6, "done": "Le reti reggono di nuovo. Rosa vi regala il pesce migliore e un consiglio: mai attraversare con la nebbia."}, {"id": "segnali_spenti", "region": "rocca_vhal", "title": "Torri che non rispondono", "client": "Lidia, guida delle rovine", "brief": "Le torri minori della Rocca non rispondono più ai segnali. Lidia deve riaccendere un braciere e ha bisogno di una scorta.", "minChapter": 4, "pool": ["Skeleton", "Wraith"], "n": [3, 5], "elite": false, "law": "no_fiamma", "rewardGold": 200, "rewardRep": 6, "done": "Il braciere brucia di nuovo, sottile e rosso. Lidia sorride per la prima volta e dice che la strada da qui è sua."}, {"id": "armeria_vuota", "region": "rocca_vhal", "title": "L'armeria sotto la torre", "client": "Silvano, comandante di pattuglia", "brief": "Silvano vuole le casse dell'armeria prima che qualcun altro le raggiunga. Non dice chi, né perché lo chiede a voi.", "minChapter": 5, "pool": ["Orc", "Stone Golem"], "n": [3, 4], "elite": true, "law": null, "rewardGold": 240, "rewardRep": 7, "done": "Le casse sono vostre per poche ore, poi spariscono. Silvano paga e vi chiede di non ricordare l'ora."}, {"id": "canto_funebre", "region": "rocca_vhal", "title": "Il canto delle mura", "client": "Viola, inquisitrice", "brief": "Un coro di voci morte si leva ogni notte dalla cinta. Viola vuole capire chi lo guida e chi lo ascolta.", "minChapter": 6, "pool": ["Wraith", "Lich"], "n": [2, 3], "elite": false, "law": "nessuna_magia", "rewardGold": 260, "rewardRep": 8, "done": "Il canto si spezza a metà. Viola resta immobile un attimo e poi ordina di tornare indietro, senza altre parole."}, {"id": "sala_senza_nome", "region": "trono_vuoto", "title": "La sala che aspetta", "client": "Marta, archivista della Gilda", "brief": "Nessuna mappa porta al Trono Vuoto, ma Marta ha trovato tre ricevute di pagamento. Vuole le ricevute o chi le ha firmate.", "minChapter": 8, "pool": ["Lich", "Stone Golem"], "n": [3, 4], "elite": false, "law": "no_oggetti", "rewardGold": 340, "rewardRep": 9, "done": "Le ricevute non erano pagamenti, ma nomi. Marta ne legge uno e smette di scrivere per un'ora."}, {"id": "guardia_ombra", "region": "trono_vuoto", "title": "Guardie senza stendardo", "client": "Aurelia, Prima Custode", "brief": "Aurelia non ammette di aver mandato nessuno qui, ma vuole che i suoi uomini smettano di tornare cambiati. Pagherà bene il silenzio.", "minChapter": 9, "pool": ["Wraith", "Dragon Whelp", "Lich"], "n": [3, 5], "elite": false, "law": null, "rewardGold": 400, "rewardRep": 10, "done": "Quello che la Prima Custode chiedeva non c'è più. Aurelia paga con calma, senza chiedere cosa avete visto."}, {"id": "radici_altare", "region": "santuario", "title": "Radici sull'altare", "client": "Fra' Odo, sacrestano", "brief": "Le radici stanno stritolando l'altare del Santuario. Fra' Odo vuole che resti in piedi almeno fino alla prossima messa.", "minChapter": 3, "pool": ["Dire Wolf", "Giant Spider"], "n": [2, 4], "elite": false, "law": "no_taglio", "rewardGold": 160, "rewardRep": 5, "done": "L'altare regge, graffiato. Fra' Odo posa un ramo d'ulivo nel punto più rotto."}, {"id": "pellegrini_persi", "region": "santuario", "title": "Pellegrini fuori strada", "client": "Lidia, guida delle rovine", "brief": "Un gruppo di pellegrini è rimasto bloccato nelle navate invase. Lidia li conosce uno per uno e vuole riportarli tutti a casa.", "minChapter": 4, "pool": ["Goblin", "Mimic", "Giant Spider"], "n": [3, 4], "elite": false, "law": null, "rewardGold": 200, "rewardRep": 6, "done": "I pellegrini escono tutti, sporchi e vivi. Lidia ne conta venti due volte e si siede su un gradino."}, {"id": "fornace_ferma", "region": "miniere_brace", "title": "Fornace senza fuoco", "client": "Brunilde, capomastra", "brief": "Una galleria laterale scotta troppo per essere toccata. Brunilde vuole che qualcosa di vivo lasci la fornace prima che salti tutto.", "minChapter": 3, "pool": ["Ember Elemental", "Hellhound"], "n": [2, 3], "elite": false, "law": "no_elementi", "rewardGold": 180, "rewardRep": 5, "done": "La fornace si raffredda a un colore sopportabile. Brunilde vi stringe la mano, e la mano è ancora calda."}, {"id": "carrello_perduto", "region": "miniere_brace", "title": "Il carrello del filone", "client": "Dario, minatore", "brief": "Un carrello di minerale pregiato è fermo oltre un pozzo cedevole. Dario lo vuole recuperare prima del cambio turno.", "minChapter": 4, "pool": ["Mimic", "Stone Golem"], "n": [2, 3], "elite": false, "law": "no_oggetti", "rewardGold": 210, "rewardRep": 6, "done": "Il carrello torna su con tutto il suo carico. Dario ne tira fuori una pepita e ve la mette in tasca, di nascosto."}, {"id": "cunicolo_nero", "region": "miniere_brace", "title": "Il cunicolo che respira", "client": "Brunilde, capomastra", "brief": "Dal cunicolo nord arriva un respiro regolare, a volte un battito. Brunilde non ci manda più nessuno e non vuole nemmeno sapere cosa sia.", "minChapter": 5, "pool": ["Dragon Whelp", "Ember Elemental", "Hellhound"], "n": [3, 4], "elite": true, "law": null, "rewardGold": 260, "rewardRep": 7, "done": "Il respiro si ferma. Brunilde sigilla il cunicolo con una lastra di ferro e un segno di gesso."}, {"id": "diario_gelato", "region": "presidio_gelo", "title": "Il diario del capitano", "client": "Lidia, guida delle rovine", "brief": "Lidia cerca il diario di un capitano rimasto nel Presidio di Gelo. Non spiega perché lo cerca, ma stringe la sciarpa troppo forte.", "minChapter": 5, "pool": ["Skeleton", "Wraith", "Stone Golem"], "n": [3, 4], "elite": false, "law": "no_luce", "rewardGold": 250, "rewardRep": 7, "done": "Il diario era dove doveva essere. Lidia lo apre alla prima pagina, lo richiude e lo mette via senza parlare."}, {"id": "mura_ghiacciate", "region": "presidio_gelo", "title": "Mura che si aprono", "client": "Silvano, comandante di pattuglia", "brief": "Il suolo del Presidio cede sotto i passi e inghiotte chi non conosce il percorso. Silvano vuole sapere quale parte tiene ancora.", "minChapter": 6, "pool": ["Stone Golem", "Troll"], "n": [2, 4], "elite": true, "law": null, "rewardGold": 290, "rewardRep": 8, "done": "Avete tracciato una via sicura. Silvano la copia su un pezzo di corteccia e se la porta via, con la faccia di chi ha conti da fare."}, {"id": "profughi_dazio", "region": "ponte_dannati", "title": "Il dazio dei profughi", "client": "Anselmo, capo profugo", "brief": "Una colonna di profughi aspetta di passare da giorni. Anselmo non ha molto da dare, ma chi controlla il ponte non fa passare nessuno.", "minChapter": 4, "pool": ["Orc", "Gnoll"], "n": [3, 5], "elite": false, "law": null, "rewardGold": 200, "rewardRep": 7, "done": "La colonna attraversa il ponte a gruppi. Anselmo vi consegna tutto quello che ha, e voi ne accettate solo una parte."}, {"id": "gola_sotto", "region": "ponte_dannati", "title": "Sotto il ponte", "client": "Rosa, pescatrice di palude", "brief": "Rosa sostiene di aver sentito qualcosa battere sotto le arcate. Vuole una scorta sul letto della gola, e vuole che resti pulito.", "minChapter": 6, "pool": ["Basilisk", "Giant Spider"], "n": [2, 3], "elite": false, "law": null, "rewardGold": 280, "rewardRep": 8, "done": "Sotto le arcate non c'è più nulla che batte. Rosa risale la gola per ultima e non guarda indietro."}], "intro": "Incarichi opzionali dei luoghi del mondo: li trovi in Gilda o nei villaggi, pagano oro e reputazione."};
function tacScenesFor(tm,regionId){ const seen=(tm.camp&&tm.camp.scenesSeen)||{}, cl=tm.cleared||{}; return TAC_SCENES.scenes.filter(s=>!seen[s.id]&&(!s.after||cl[s.after])&&(!s.before||!cl[s.before])&&(!s.region||!s.region.length||s.region.indexOf(regionId)>=0)); }
function tacCommissionsAt(tm,regionId){ const n=Object.keys(tm.cleared||{}).length; return TAC_COMM.commissions.filter(c=>c.region===regionId).map(c=>({c,open:n>=c.minChapter,done:!!(tm.comm&&tm.comm[c.id])})); }

/* ---------- 1.7.0: tempo, calendario, meteo, feste ---------- */
const TAC_TIME={"months": [{"id": "brinata", "name": "Mese della Brina", "season": "inverno", "flavor": "Il fiato si fa nuvola e le pozze di Hollowmark tengono il ghiaccio."}, {"id": "lunascura", "name": "Luna Scura", "season": "inverno", "flavor": "Le notti più lunghe: si conta la legna e si evitano i vicoli."}, {"id": "cenerale", "name": "Cenerale", "season": "inverno", "flavor": "Cenere dei camini sulla neve vecchia, e le scorte che calano."}, {"id": "gemme", "name": "Tempo delle Gemme", "season": "primavera", "flavor": "Il disgelo scioglie i sentieri in fango e riporta le carovane."}, {"id": "fangotondo", "name": "Fangotondo", "season": "primavera", "flavor": "Piogge lunghe, stivali pesanti, fiumi che mangiano le rive."}, {"id": "primofieno", "name": "Primo Fieno", "season": "primavera", "flavor": "Si taglia l'erba alta, e i ricordi del gelo sembrano lontani."}, {"id": "solealto", "name": "Sole Alto", "season": "estate", "flavor": "Il caldo spacca le pietre e allunga le giornate di lavoro."}, {"id": "zanzara", "name": "Mese della Zanzara", "season": "estate", "flavor": "Le paludi ronzano, le febbri girano per i vicoli bassi."}, {"id": "granofalce", "name": "Granofalce", "season": "estate", "flavor": "Mietitura sotto un cielo bianco, falci e canti stanchi."}, {"id": "vendemmia", "name": "Vendemmia Magra", "season": "autunno", "flavor": "Poca uva, tanto vino annacquato, e storie da taverna."}, {"id": "foglianera", "name": "Foglia Nera", "season": "autunno", "flavor": "Le foglie marciscono nei fossi e l'aria sa di ferro bagnato."}, {"id": "primanebbia", "name": "Prima Nebbia", "season": "autunno", "flavor": "La nebbia scende dal bosco e i cancelli si chiudono presto."}], "seasons": {"inverno": "Il gelo chiude i passi, la Gilda paga di meno e la gente stringe i conti attorno ai bracieri.", "primavera": "Il disgelo porta fango, carovane e fame di lavoro: gli incarichi si moltiplicano fuori dalle mura.", "estate": "Giorni lunghi e polvere, mercato pieno fino a sera, ma nelle paludi la febbre morde.", "autunno": "Raccolto, nebbie e mercanti in fretta di partire: la città si prepara al buio che viene."}, "phases": {"alba": "Campane lente, panettieri al lavoro e le guardie che cambiano turno.", "giorno": "Voci, carri e ferro battuto: la luce piena non perdona nessuno.", "tramonto": "Le ombre si allungano, si chiudono le botteghe e si accendono le prime torce.", "notte": "Silenzio teso, passi in ronda e finestre sbarrate fino al mattino."}, "weather": {"sereno": "Cielo limpido: il sole mostra ogni crepa delle mura.", "nuvoloso": "Cielo basso: nuvole grigie e luce piatta, senza ombre.", "pioggia": "Pioggia fitta: i rigagnoli portano via il fango dalle strade.", "nebbia": "Nebbia: il mondo finisce a dieci passi dal naso.", "neve": "Neve: fiocchi pesanti, passi ovattati e dita intorpidite.", "tempesta": "Tempesta: vento, lampi e tegole che volano nei vicoli."}, "phaseLines": {"citta": {"alba": ["Le campane suonano piano e il fornaio apre il battente, con odore di pane caldo.", "Le guardie smontano dal turno sulle mura, tra sbadigli e borracce vuote."], "giorno": ["Il mercato urla prezzi, i carri stridono sul selciato e il fabbro batte senza pause.", "Fumo di forge e di spezie, e la Gilda ha già una fila al portone di ferro."], "tramonto": ["I mercanti ritirano i banchi e il lampionaio passa con la scala sulla spalla.", "Dalle locande sale odore di brodo, e i tavoli si riempiono di mercenari."], "notte": ["Le ronde battono i vicoli, e le porte delle botteghe restano sprangate.", "Dalla locanda arriva una canzone stonata, poi il silenzio di una città in guardia."]}, "villaggio": {"alba": ["Un gallo stonato sveglia le case, e il fumo sale sottile dai comignoli.", "Una donna attinge al pozzo, senza alzare gli occhi verso gli stranieri."], "giorno": ["I bambini giocano lontano dal camposanto, e i vecchi guardano la strada dalle soglie.", "Odore di fieno e di letame, e qualcuno ripara un tetto in silenzio."], "tramonto": ["Le greggi rientrano e le porte si chiudono una dopo l'altra, in fretta.", "La luce rossa sporca i muri di calce, e nessuno resta fuori a chiacchierare."], "notte": ["Cani che abbaiano alla campagna e una sola lampada accesa nella casa del pozzo.", "Dietro le imposte si sente respirare piano, come se tutti ascoltassero."]}, "bosco": {"alba": ["La rugiada pesa sulle foglie e gli uccelli gridano prima che la luce arrivi in basso.", "Una lama di sole entra tra i rami storti e scalda il muschio umido."], "giorno": ["Il vento scuote le chiome con un rumore di mare, e il sottobosco odora di resina.", "Radici nodose sbucano dal sentiero, e ogni tanto un ramo scricchiola da solo."], "tramonto": ["Le ombre degli alberi si fondono e il sentiero sembra spostarsi sotto i piedi.", "Gli ultimi uccelli tacciono tutti insieme, e il bosco trattiene il fiato."], "notte": ["Gufi e foglie secche: ogni passo suona più forte, e qualcosa ti segue a distanza.", "Il buio tra i tronchi è totale, e due occhi brillano un istante tra i rami."]}, "rovina": {"alba": ["La luce pallida scivola sulle pietre crollate e fa fumare l'umidità dei sotterranei.", "Piccioni escono dai muri sventrati, e le loro ali rimbombano nel vuoto."], "giorno": ["Polvere sospesa nei raggi che filtrano dal tetto sfondato, e un odore di terra vecchia.", "Una pietra si stacca da qualche parte e cade, poi di nuovo il silenzio."], "tramonto": ["Le ombre riempiono le navate rotte, e il freddo sale dalle lastre del pavimento.", "I muri diventano rossi un attimo e poi grigi, come cenere sul fuoco spento."], "notte": ["Il vento fischia nei vani vuoti, e a tratti sembra un sussurro di nomi.", "Il buio è denso, e dal fondo arriva un graffiare lento sulla pietra."]}, "miniera": {"alba": ["I minatori scendono con le lampade accese, e il montacarichi geme sulla fune.", "Il fumo dei bracieri si mischia alla nebbia sul pozzo d'ingresso."], "giorno": ["Picconi che battono a ritmo, e polvere di carbone che si attacca alla gola.", "Carrelli stridono sulle rotaie, e dalle gallerie sale aria calda e chiusa."], "tramonto": ["Il turno finisce e le facce nere salgono in silenzio, con le lampade ormai spente.", "Il pozzo sputa un ultimo soffio di calore, e il cielo sembra più freddo di prima."], "notte": ["Qualcosa sotto terra batte ancora, a ritmo diverso dai picconi.", "Le lampade dei guardiani oscillano sull'ingresso, e dal fondo viene odore di zolfo."]}, "passo": {"alba": ["Il vento taglia la gola della roccia e porta odore di neve lontana.", "Il sole sfiora solo la cima, e il ponte resta nell'ombra blu ancora per ore."], "giorno": ["Le assi del ponte cigolano sotto il vento, e sotto si sente l'acqua che rimbomba.", "Una carovana avanza a fatica, e i muli sbuffano sulle pietre scivolose."], "tramonto": ["La roccia diventa rame, poi nera: il freddo scende prima della luce.", "Corvi si raccolgono sulle catene del ponte, e nessun viaggiatore si ferma più."], "notte": ["Il vento ulula tra le pareti, e le catene battono come campane spezzate.", "Giù nel burrone qualcosa cade, e non si sente toccare il fondo."]}, "palude": {"alba": ["La nebbia bassa striscia sull'acqua nera, e le rane si zittiscono una a una.", "Il primo sole rende i canneti d'oro sporco, e le zanzare salgono a nuvole."], "giorno": ["Il caldo umido sa di marcio e di fiori molli, e il fango succhia gli stivali.", "Bolle di gas salgono dalla melma, e ogni passo affonda un po' più del precedente."], "tramonto": ["Le lucciole sporche si accendono tra i giunchi, e l'aria si fa pesante come lana bagnata.", "Un coro di rospi riempie il buio nascente, e l'acqua sembra respirare."], "notte": ["Fuochi fatui galleggiano sull'acqua e il fango gorgoglia a ogni passo.", "Un tonfo lento nel canneto: qualcosa di grosso cambia posto senza fretta."]}, "fortezza": {"alba": ["Il corno suona sugli spalti, e le bandiere sbattono contro un cielo ancora grigio.", "Sulle mura il ferro delle armature fuma di brina, e i sergenti urlano il turno."], "giorno": ["Passi di ronda sui bastioni, ferro che tintinna e il cortile pieno di polvere d'addestramento.", "Dalla torre scende odore di pece e olio, e le finestre strette non lasciano vedere nulla."], "tramonto": ["Si abbassa il ponte levatoio per l'ultima volta, e le torce si accendono lungo le mura.", "L'ombra della rocca si allunga sulla piana come una lama, e nessun cancello resta aperto."], "notte": ["Le sentinelle si danno la parola d'ordine sottovoce, e il vento passa tra le feritoie.", "Nei corridoi vuoti rimbomba un passo che non appartiene a nessuna guardia."]}}, "weatherLines": {"citta": {"sereno": ["Il sole scalda i tetti di ardesia e ogni banco del mercato getta la sua ombra netta.", "Bucato steso tra i vicoli, e il fumo delle forge sale dritto nel cielo pulito."], "nuvoloso": ["Le nuvole schiacciano i comignoli, e il mercato si affretta prima che peggiori.", "La luce è spenta e piatta, e le guardie borbottano sul cambio turno."], "pioggia": ["L'acqua scorre nelle grondaie di pietra, e il selciato diventa un fiume di fango.", "Mantelli bagnati nella locanda, odore di lana fradicia e di brace."], "nebbia": ["La nebbia inghiotte le torri, e i lampioni diventano aloni gialli senza forma.", "Nei vicoli si sentono passi senza vedere nessuno, e le guardie gridano per riconoscersi."], "neve": ["La neve imbianca i tetti e attutisce i carri, e dalle forge sale fumo grasso.", "Bambini sulle scale della Gilda, e tracce fresche di stivali lungo il muro grigio."], "tempesta": ["Il vento strappa le insegne dai ganci e le persiane sbattono come tamburi.", "I lampi illuminano le mura grigie, e le tegole cadono nei vicoli."]}, "villaggio": {"sereno": ["Il sole asciuga i panni sulle corde, e le galline razzolano tra le tombe basse.", "Dal campo arriva odore di fieno, ma nessuno canta mentre lavora."], "nuvoloso": ["Il cielo si abbassa sul camposanto, e i contadini guardano le nuvole con sospetto.", "L'aria pesa, e le porte restano socchiuse in attesa di qualcosa."], "pioggia": ["La pioggia batte sui tetti di paglia e trasforma la piazza in una pozza scura.", "Dal pozzo sale odore di terra bagnata, e le lapidi lucide sembrano piangere."], "nebbia": ["La nebbia sale dai campi e nasconde il confine tra le case e il camposanto.", "Un campanaccio suona da qualche parte, ma non si capisce da dove."], "neve": ["La neve copre le lapidi sventrate e per un po' sembrano tutte uguali.", "Dai camini sale fumo di torba, e le impronte si fermano davanti a una porta chiusa."], "tempesta": ["Il vento sbatte i battenti e il tuono fa tremare i vetri delle case sbarrate.", "Un lampo mostra il camposanto sventrato, e un cane urla senza fermarsi."]}, "bosco": {"sereno": ["Chiazze di sole cadono tra i tronchi, ma il bosco resta freddo ai piedi.", "Il vento muove i rami all'incontrario, e gli uccelli non si avvicinano al sentiero."], "nuvoloso": ["Sotto le chiome la luce è verde e fioca, come in fondo a uno stagno.", "L'aria è ferma e umida, e ogni foglia che cade fa rumore."], "pioggia": ["La pioggia filtra dai rami in gocce grosse, e il sentiero diventa una poltiglia di foglie.", "Il muschio fradicio sa di terra viva, e i tronchi lucidi sembrano muoversi."], "nebbia": ["La nebbia si impiglia tra i rami e gli alberi paiono avvicinarsi a ogni passo.", "Non si vedono più i sentieri: solo tronchi grigi e il rumore delle proprie scarpe."], "neve": ["La neve resta sui rami storti e cade a ciuffi sul collo di chi passa.", "Tracce di animali che non conosci attraversano il sentiero e spariscono tra i tronchi."], "tempesta": ["Il vento piega le chiome e i rami spezzati schioccano come ossa.", "Un fulmine spacca un tronco in lontananza, e l'odore di legno bruciato arriva subito."]}, "rovina": {"sereno": ["La luce entra dal tetto crollato e disegna colonne di polvere sulle lastre.", "Le pietre scaldate dal sole odorano di muffa e di cera antica."], "nuvoloso": ["Il cielo grigio pesa sugli archi spezzati, e le navate sembrano più profonde.", "Il vento entra dalle crepe e muove le ragnatele come sudari."], "pioggia": ["Gocce cadono dal soffitto aperto e tamburellano sulle tombe scoperchiate.", "L'acqua scende nei sotterranei con un rumore lento, e l'aria sa di muffa."], "nebbia": ["La nebbia riempie le navate e rende le colonne figure immobili in attesa.", "I passi si perdono nella foschia, e ogni eco sembra arrivare da un altro punto."], "neve": ["Fiocchi cadono dal tetto rotto e si posano sulle statue senza testa.", "Il gelo scricchiola tra le lastre, e il respiro si ferma in aria."], "tempesta": ["Il tuono rimbomba nelle volte e la pioggia sfonda ciò che restava dei tetti.", "Un lampo mostra un volto scolpito, e per un attimo sembra aver cambiato espressione."]}, "miniera": {"sereno": ["Il sole illumina la bocca del pozzo, ma le gallerie restano nere come sempre.", "Polvere rossa sui carrelli e sui volti, e il cielo troppo limpido per quel posto."], "nuvoloso": ["Il fumo dei bracieri resta basso sotto le nuvole, e la polvere si attacca ai vestiti.", "Nessun cambio di luce lungo le rotaie: il tempo conta solo per chi sta fuori."], "pioggia": ["L'acqua cola nelle gallerie e le pompe ansimano per tenere asciutto il fondo.", "Il fango rosso si mischia al carbone e rende scivolose le passerelle."], "nebbia": ["La nebbia riempie il pozzo e le lampade sembrano galleggiare nel nulla.", "Il vapore delle gallerie si fonde con la foschia e nasconde le rotaie."], "neve": ["La neve si scioglie attorno ai bracieri e lascia pozze nere sulla terra.", "I minatori scendono con le sciarpe sul viso, e il pozzo fuma come una bocca."], "tempesta": ["Il vento fischia nel pozzo e fa tremare i sostegni di legno.", "Il tuono si somma ai colpi sotto terra, e nessuno sa distinguerli."]}, "passo": {"sereno": ["Il cielo è di un blu duro e ogni sasso della gola proietta un'ombra netta.", "Il sole scalda le assi del ponte, ma il vento resta gelido contro il viso."], "nuvoloso": ["Le nuvole sfiorano la cresta e il ponte sembra sospeso nel nulla.", "Il vento porta odore di neve e fa dondolare le catene."], "pioggia": ["L'acqua rende le assi viscide, e ogni passo sul ponte è una scommessa.", "La pioggia gela appena tocca la roccia, e le pareti luccicano."], "nebbia": ["La nebbia riempie la gola e il ponte svanisce a pochi passi, senza fine.", "Si sente l'acqua sotto ma non si vede: la corda del ponte è l'unico appiglio."], "neve": ["La neve si accumula sulle assi e il vento la solleva in raffiche cieche.", "Le tracce della carovana precedente sono già coperte, e restano solo i corvi."], "tempesta": ["Il vento scuote il ponte come un'altalena, e le catene urlano contro la roccia.", "I lampi mostrano il burrone sotto i piedi, e il tuono rimbalza da una parete all'altra."]}, "palude": {"sereno": ["Il sole bolle sull'acqua bassa e la puzza di marcio sale in ondate.", "Libellule e zanzare in nuvole, e il fango asciutto si spacca ai bordi."], "nuvoloso": ["Il cielo grigio si specchia nell'acqua nera e non si capisce dove finisca.", "L'aria è ferma e umida, e il sudore non asciuga più."], "pioggia": ["La pioggia crivella la superficie e i sentieri di tavole spariscono sott'acqua.", "Il fango sale alle caviglie e l'odore di terra marcia si fa più forte."], "nebbia": ["La nebbia bianca copre i canneti e confonde le distanze: ogni suono è vicino.", "Fuochi fatui galleggiano nella foschia e invitano a lasciare il sentiero."], "neve": ["La neve si scioglie sull'acqua scura e lascia solo una patina di ghiaccio sottile.", "Il gelo fa scricchiolare i canneti, e il fango indurito inganna il passo."], "tempesta": ["Il vento piega i giunchi e le onde nere lambiscono i sentieri di tavole.", "Un lampo illumina un'ombra enorme tra i canneti, poi il buio torna più fitto."]}, "fortezza": {"sereno": ["Il sole sfavilla sulle punte delle picche, e le bandiere stanno rigide al vento.", "Dalle mura si vede la piana fino all'orizzonte: nessuno può avvicinarsi di nascosto."], "nuvoloso": ["Le nuvole schiacciano le torri, e la pietra scura assorbe tutta la luce.", "Il vento porta odore di ferro e di pece, e il cortile sembra più stretto."], "pioggia": ["La pioggia lava il sangue vecchio dai gradini, e le gargolle vomitano acqua sporca.", "Dentro, le torce sfrigolano per l'umidità e le armature gocciolano."], "nebbia": ["La nebbia nasconde le mura e dall'alto le sentinelle gridano nel vuoto.", "Il corno suona due volte nella foschia, e nessuno risponde."], "neve": ["La neve copre gli spalti e le sentinelle battono i piedi per scaldarsi.", "Il ponte levatoio gela sui cardini, e ogni passo nel cortile lascia un'orma netta."], "tempesta": ["Il vento fischia nelle feritoie e i lampi rendono la rocca una sagoma bianca.", "Un tuono scuote le fondamenta, e le torce si spengono tutte insieme."]}}, "closed": {"emporio": "L'emporio è chiuso: la serranda è abbassata e il bottegaio dorme sopra il negozio.", "fabbro": "La forgia è spenta e il fabbro è tornato a casa: ripassa domattina.", "addestratore": "Il cortile d'addestramento è vuoto e il maestro non riceve a quest'ora."}};
const TAC_FEST={"festivals": [{"id": "veglia-del-primo-ceppo", "month": 0, "day": 3, "name": "Veglia del Primo Ceppo", "text": "Si veglia un ceppo di quercia fino all'alba. Odore di resina e vino caldo, i vecchi ricordano chi è mancato durante l'anno. Un oste ti fa posto accanto al fuoco.", "regions": ["hollowmark", "borgo_senzanome"], "effect": {"gold": 0, "hpPct": 15, "rep": 1, "item": null}, "cta": "Siedi alla veglia"}, {"id": "fiera-del-ghiaccio-vivo", "month": 1, "day": 9, "name": "Fiera del Ghiaccio Vivo", "text": "Sul lago gelato di Pietrafonda si vendono lame, pellicce e pesce affumicato. Si pattina male e si bara alle carte. I mercanti scontano chi ride della loro merce.", "regions": ["pietrafonda", "hollowmark"], "effect": {"gold": 25, "hpPct": 0, "rep": 0, "item": null}, "cta": "Gira tra i banchi"}, {"id": "giorno-del-lutto", "month": 2, "day": 14, "name": "Giorno del Lutto", "text": "La città si ferma. Le botteghe chiudono, le campane suonano una volta per ogni caduto dell'anno. Nessuno parla. In silenzio ti porgono un lume da posare sulle mura.", "regions": ["hollowmark", "borgo_senzanome", "santuario"], "effect": {"gold": 0, "hpPct": 0, "rep": 3, "item": null}, "cta": "Posa un lume"}, {"id": "risveglio-delle-gemme", "month": 3, "day": 5, "name": "Risveglio delle Gemme", "text": "Alle prime gemme un guardaboschi anziano benedice il bosco. Si spargono semi sul sentiero, l'aria sa di terra bagnata. Ti danno un mazzo d'erbe per la strada.", "regions": ["bosco_nero", "santuario"], "effect": {"gold": 0, "hpPct": 10, "rep": 1, "item": "erba"}, "cta": "Prendi le erbe"}, {"id": "gara-dei-fabbri", "month": 4, "day": 21, "name": "Gara dei Fabbri", "text": "Alle miniere i fabbri si sfidano a battere il chiodo più dritto in cento colpi. Fumo, martelli, scommesse urlate. Il vincitore offre da bere a tutti.", "regions": ["miniere_brace", "pietrafonda"], "effect": {"gold": 15, "hpPct": 0, "rep": 1, "item": null}, "cta": "Scommetti sul fabbro"}, {"id": "banchetto-dei-semi", "month": 5, "day": 18, "name": "Banchetto dei Semi", "text": "In piazza si apparecchia su assi e botti: pane scuro, formaggio, zuppa d'ortica. Chi arriva a mani vuote mangia lo stesso. Si baratta il grano da semina.", "regions": ["borgo_senzanome", "pietrafonda"], "effect": {"gold": 0, "hpPct": 20, "rep": 1, "item": null}, "cta": "Mangia con tutti"}, {"id": "corsa-delle-paratoie", "month": 6, "day": 7, "name": "Corsa delle Paratoie", "text": "Nelle paludi si corre su barche piatte tra le chiuse. Fango, urla, un arbitro con un corno di bue. Chi punta sul vincitore raddoppia, gli altri bestemmiano.", "regions": ["salnera"], "effect": {"gold": 30, "hpPct": 0, "rep": 0, "item": null}, "cta": "Punta sulla barca"}, {"id": "sagra-dei-lanterni", "month": 7, "day": 16, "name": "Sagra dei Lanterni", "text": "Al tramonto i lanterni salgono dal santuario sopra gli alberi. Silenzio, poi flauti. Un frate vende ceri a poco e ti benedice senza chiedere altro.", "regions": ["santuario", "bosco_nero"], "effect": {"gold": 0, "hpPct": 8, "rep": 2, "item": null}, "cta": "Accendi un lanterno"}, {"id": "rito-del-primo-covone", "month": 8, "day": 12, "name": "Rito del Primo Covone", "text": "Il primo covone si lega con un nastro nero e si porta in processione al tempio. Polvere di paglia, canti stonati, bambini sulle spalle. Poi si mangia tutti insieme.", "regions": ["borgo_senzanome", "hollowmark"], "effect": {"gold": 10, "hpPct": 10, "rep": 1, "item": null}, "cta": "Segui la processione"}, {"id": "giorno-del-grano-nero", "month": 9, "day": 10, "name": "Giorno del Grano Nero", "text": "Si macina l'ultimo grano nella notte, tra i mulini del borgo. Farina sulle ciglia, pane caldo a ogni uscio. I mugnai ti vendono una pagnotta che vale più del prezzo.", "regions": ["pietrafonda", "borgo_senzanome"], "effect": {"gold": 20, "hpPct": 12, "rep": 0, "item": null}, "cta": "Compra il pane"}, {"id": "vendemmia-delle-ombre", "month": 10, "day": 22, "name": "Vendemmia delle Ombre", "text": "I grappoli si colgono dopo il tramonto, a lume di torcia. Mani viola, risate, un vecchio che canta male. Ti porgono una brocca e un cesto d'erbe aromatiche.", "regions": ["hollowmark", "bosco_nero"], "effect": {"gold": 0, "hpPct": 10, "rep": 1, "item": "erba"}, "cta": "Aiuta la vendemmia"}, {"id": "notte-dei-nomi-spenti", "month": 11, "day": 15, "name": "Notte dei Nomi Spenti", "text": "Al tempio si dicono a bassa voce i nomi dei morti senza tomba. Nessuno applaude. Le candele colano sulle mani, il sagrestano conta fino a cento.", "regions": ["hollowmark", "santuario"], "effect": {"gold": 0, "hpPct": 5, "rep": 2, "item": "pozione"}, "cta": "Pronuncia un nome"}], "market": {"every": 7, "name": "Giorno di mercato", "text": "Ogni sette giorni le bancarelle invadono le piazze: pane, ferri, cianfrusaglie. I mercanti abbassano i prezzi pur di chiudere prima del tramonto.", "discount": 0.1}, "heralds": [{"season": "inverno", "text": "Il ghiaccio sul canale della Gilda ha ceduto ieri. Due carrettieri a bagno, un mulo perso. La Gilda promette di segnare i punti deboli."}, {"season": "inverno", "text": "Il prezzo della legna è salito di un terzo. I tintori del quartiere basso protestano, la pattuglia presidia i depositi."}, {"season": "inverno", "text": "Sul sentiero del bosco hanno trovato un lupo magro sotto la neve. Non era un lupo. I guardaboschi non dicono altro."}, {"season": "inverno", "text": "Il tempio distribuisce minestra dopo il vespro, fino a esaurimento. Portate la vostra ciotola, la coda comincia al tramonto."}, {"season": "inverno", "text": "Chiuso il passo a nord per slavina. Le carovane aspettano a Pietrafonda e rincarano il sale a chi ha fretta."}, {"season": "inverno", "text": "Tre botteghe di Borgo Senzanome hanno sbarrato le porte con le assi. Il camposanto, dicono, ha lavorato di notte."}, {"season": "primavera", "text": "Il disgelo ha portato in secca tre barche vicino alle chiuse di Salnera. I barcaioli cercano ancora il quarto uomo."}, {"season": "primavera", "text": "Il mercato del bestiame riapre in piazza. Controllate i denti dei cavalli: la pattuglia ha già sequestrato due truffe."}, {"season": "primavera", "text": "La Gilda cerca nuove reclute. Paga modesta, vitto incluso, nessuna domanda sul passato. Si presentino al portone di ferro."}, {"season": "primavera", "text": "Nel bosco fioriscono funghi che non dovrebbero esistere. Elio avverte: chi li raccoglie li vende, ma non li mangia nessuno."}, {"season": "primavera", "text": "Pioggia da quattro giorni, strade ridotte a fango. Il fabbro del portone chiede un soldo in più per ogni ferro da cavallo."}, {"season": "primavera", "text": "Un banditore rivale è stato fermato per aver annunciato la fine della Legge sul coprifuoco. Era uno scherzo, a quanto pare."}, {"season": "estate", "text": "Caldo secco da dieci giorni. Il pozzo della piazza è sceso di due braccia e il tempio chiede di bere a turno."}, {"season": "estate", "text": "Alle miniere hanno riaperto la galleria bassa. Tre feriti per un cedimento, nessun morto. La fornace non si è fermata."}, {"season": "estate", "text": "Zanzare enormi nelle paludi. I barcaioli vendono pece e fumo a prezzo da usurai, e trovano sempre chi compra."}, {"season": "estate", "text": "Sulla strada di Pietrafonda i banditi chiedono un pedaggio gentile. La pattuglia dice di non averli visti, per ora."}, {"season": "estate", "text": "Le taverne tengono aperto fino all'alba per la festa. Il cuoco della Locanda del Corvo giura che il suo stufato è morto di vecchiaia."}, {"season": "estate", "text": "Un temporale ha spaccato il campanile del Santuario. I frati chiedono mani e travi, offrono preghiere e pane duro."}, {"season": "autunno", "text": "Il raccolto è buono ma le tasse sono alte. Nei borghi si mormora che il grano nero basti per il pane, non per la Gilda."}, {"season": "autunno", "text": "Foschia fitta ogni mattina fino a mezzogiorno. Si raccomanda di non uscire dalle mura senza una lanterna e un compagno."}, {"season": "autunno", "text": "Al mercato è comparsa la mela rossa di Pietrafonda, quasi dolce. Un cesto costa quanto un coltello, e ne vale la pena."}, {"season": "autunno", "text": "La pattuglia ha anticipato il coprifuoco di un'ora. Silvano non spiega il motivo, e a Hollowmark nessuno lo chiede."}, {"season": "autunno", "text": "Le foglie coprono le strade del bosco. I viandanti perdono il sentiero, i guardaboschi guadagnano mance."}, {"season": "autunno", "text": "Riapre la fiera dei morti in Borgo Senzanome: candele, crisantemi e pasticcini alla mandorla. Si entra a capo scoperto."}], "seasonEvents": [{"id": "ghiaccio-sottile", "season": "inverno", "kinds": ["palude", "bosco", "passo"], "title": "Ghiaccio sottile", "text": "Il sentiero attraversa un ruscello ghiacciato. Il ghiaccio cede sotto il piede e ti bagna fino al ginocchio. Ti asciughi come puoi, tremando.", "effect": {"gold": 0, "hpPct": -8, "item": null}}, {"id": "fuoco-del-viandante", "season": "inverno", "kinds": ["bosco", "villaggio", "rovina"], "title": "Il fuoco del viandante", "text": "Un vecchio carbonaio ti vede gelare e ti offre il suo fuoco e un tozzo di pane. Non vuole nulla, ma lascia una pozione nel tuo zaino.", "effect": {"gold": 0, "hpPct": 10, "item": "pozione"}}, {"id": "fiori-di-brina", "season": "primavera", "kinds": ["bosco", "rovina"], "title": "Fiori di brina", "text": "Tra le radici spuntano erbe chiare, coperte di rugiada gelata. Le riconosci: le raccogli con cura e ne ricavi un mazzetto utile.", "effect": {"gold": 0, "hpPct": 0, "item": "erba"}}, {"id": "fango-di-primavera", "season": "primavera", "kinds": ["citta", "villaggio", "palude"], "title": "Fango di primavera", "text": "Il disgelo ha reso la strada un pantano. Un carro si è ribaltato e ci metti mezza mattina ad aiutare. Il carrettiere ti paga con riconoscenza.", "effect": {"gold": 18, "hpPct": -5, "item": null}}, {"id": "caldo-di-mezzogiorno", "season": "estate", "kinds": ["palude", "miniera", "passo"], "title": "Caldo di mezzogiorno", "text": "Il sole picchia senza pietà e l'acqua nella borraccia scotta. Arrivi a destinazione stordito, con la gola secca e la testa che pulsa.", "effect": {"gold": 0, "hpPct": -10, "item": null}}, {"id": "ruscello-fresco", "season": "estate", "kinds": ["bosco", "rovina", "passo"], "title": "Ruscello fresco", "text": "Trovi una sorgente nascosta tra le rocce. L'acqua è gelata e dolce. Ti riposi all'ombra un'ora e riparti come nuovo.", "effect": {"gold": 0, "hpPct": 12, "item": null}}, {"id": "raccolto-abbandonato", "season": "autunno", "kinds": ["villaggio", "bosco", "citta"], "title": "Raccolto abbandonato", "text": "Un campo non raccolto, il padrone sparito da giorni. Prendi quel che trovi e lasci un segno sul cancello, per salvare almeno la coscienza.", "effect": {"gold": 22, "hpPct": 0, "item": "erba"}}, {"id": "nebbia-di-ottobre", "season": "autunno", "kinds": ["palude", "fortezza", "rovina", "miniera"], "title": "Nebbia di ottobre", "text": "La nebbia si chiude di colpo e perdi il sentiero. Giri a vuoto per ore. Quando esci, hai la borsa più leggera e il passo pesante.", "effect": {"gold": -12, "hpPct": -6, "item": null}}]};
const TAC_PHASES=["alba","giorno","tramonto","notte"];
const TAC_WEATHER_W={inverno:{sereno:2,nuvoloso:3,pioggia:1,nebbia:3,neve:4,tempesta:1},primavera:{sereno:4,nuvoloso:3,pioggia:4,nebbia:2,neve:0,tempesta:1},estate:{sereno:7,nuvoloso:2,pioggia:1,nebbia:0,neve:0,tempesta:2},autunno:{sereno:2,nuvoloso:3,pioggia:4,nebbia:4,neve:0,tempesta:2}};
function tacH32(s){ let h=2166136261>>>0; s=String(s); for(let i=0;i<s.length;i++){ h^=s.charCodeAt(i); h=Math.imul(h,16777619)>>>0; } h^=h>>>13; h=Math.imul(h,1274126177)>>>0; h^=h>>>16; return h>>>0; }
function tacClock(w){ const tick=Math.max(0,w.tick|0), day=Math.floor(tick/4), phase=tick%4, d=day+84, doy=d%336, month=Math.floor(doy/28), m=TAC_TIME.months[month];
  return {tick,day,phase,phaseName:TAC_PHASES[phase],year:Math.floor(d/336)+1,month,dom:doy%28+1,monthName:m.name,season:m.season}; }
function tacAdvance(w,ticks){ w.tick=Math.max(0,(w.tick|0)+(ticks|0)); w.day=Math.floor(w.tick/4); return tacClock(w); }
function tacWeatherAt(day,region){ const clk={day}, d=day+84, season=TAC_TIME.months[Math.floor((d%336)/28)].season, wt=Object.assign({},TAC_WEATHER_W[season]);
  if(region&&(region.kind==="passo"||region.id==="presidio_gelo")&&season!=="estate") wt.neve=(wt.neve||0)+3; if(region&&region.kind==="palude") wt.nebbia=(wt.nebbia||0)+2; if(region&&region.kind==="miniera"){ wt.pioggia=0; wt.neve=0; }
  const ids=Object.keys(wt), tot=ids.reduce((s,k)=>s+wt[k],0); let r=(tacH32("w"+day+":"+(region?region.id:"-"))%1000)/1000*tot; for(const k of ids){ r-=wt[k]; if(r<0) return k; } return "sereno"; }
function tacTravelCost(tm,dest,days){ const w=tacWorldInit(tm), clk=tacClock(w), we=tacWeatherAt(clk.day,dest), slow=(we==="tempesta"||we==="neve")&&["passo","palude","bosco","miniera","rovina","fortezza"].indexOf(dest.kind)>=0; return {days:days+(slow?1:0),ticks:(days+(slow?1:0))*3,slow,weather:we}; }
function tacAtmos(clk,region,we){ const pl=(TAC_TIME.phaseLines[region.kind]||{})[clk.phaseName]||[], wl=(TAC_TIME.weatherLines[region.kind]||{})[we]||[], h=tacH32("a"+clk.tick+region.id); return [pl[h%Math.max(1,pl.length)],wl[(h>>>3)%Math.max(1,wl.length)]].filter(Boolean); }
function tacFestivalToday(clk,regionId){ return TAC_FEST.festivals.find(f=>f.month===clk.month&&f.day===clk.dom&&f.regions.indexOf(regionId)>=0)||null; }
function tacMarketDay(clk){ return clk.day%TAC_FEST.market.every===0; }
function tacHerald(clk){ const l=TAC_FEST.heralds.filter(x=>x.season===clk.season); return l.length?l[tacH32("h"+clk.day)%l.length]:null; }
function tacSeasonEvent(rng,clk,region){ if(rng()>0.2) return null; const l=TAC_FEST.seasonEvents.filter(e=>e.season===clk.season&&e.kinds.indexOf(region.kind)>=0); return l.length?l[Math.floor(rng()*l.length)]:null; }

/* ---------- 1.8.0: fazioni, PNG con memoria, dicerie ---------- */
const TAC_FAC={"factions": [{"id": "custodi", "name": "Custodi della Gilda", "motto": "Le Leggi tengono in piedi la città, anche quando costano", "seat": "hollowmark", "desc": "Guardiani di Hollowmark e dei suoi registri. Ordinati, pazienti, convinti che ogni Legge sia un debito pagato in anticipo. Hanno firmato più di quanto ricordino.", "wants": "Tenere la città intera, a qualunque prezzo, e che nessuno rimetta in discussione i registri.", "rivals": ["radice", "brace"], "allies": ["mercanti", "veglia"], "tiers": ["Bandito dalla Gilda", "Sorvegliato", "Straniero", "Iscritto fidato", "Custode onorario"], "perks": {"1": "Incarichi della Gilda pagati il 5% in più", "2": "Alloggio gratuito in Gilda e accesso all'archivio di Marta", "-1": "Incarichi della Gilda pagati il 5% in meno", "-2": "Porte della Gilda chiuse, pattuglie sul tuo cammino"}}, {"id": "mercanti", "name": "Lega dei Pesi e delle Misure", "motto": "Un peso giusto non ha mai fatto male a nessuno", "seat": "pietrafonda", "desc": "Mercanti di Pietrafonda, tengono le bilance e le strade. Cortesi, puntuali, mai gratuiti. Sanno il prezzo di tutto e il valore di quasi niente.", "wants": "Strade aperte, dazi bassi e un monopolio sulle merci che passano per le mura.", "rivals": ["barcaioli", "brace"], "allies": ["custodi", "radice"], "tiers": ["Nemico dei pesi", "Cliente sgradito", "Sconosciuto", "Socio", "Fratello di bilancia"], "perks": {"1": "Sconto del 5% nei negozi della Lega", "2": "Sconto del 10% e un mulo gratis per i viaggi lunghi", "-1": "Prezzi maggiorati del 10% nei loro negozi", "-2": "Rifiutano di venderti pozioni e armi"}}, {"id": "radice", "name": "Cerchio della Radice", "motto": "Il bosco ricorda chi lo rispetta", "seat": "bosco_nero", "desc": "Guardaboschi ed erboristi del Bosco Torto. Parlano poco e guardano molto. Preferiscono un albero in piedi a una promessa fatta in città.", "wants": "Che nessuno tagli più del necessario, e che i morti del bosco restino dove sono.", "rivals": ["mercanti", "brace"], "allies": ["veglia", "barcaioli"], "tiers": ["Taglialegna", "Intruso", "Sconosciuto", "Ospite del bosco", "Fratello della radice"], "perks": {"1": "Erbe e tisane curative a metà prezzo", "2": "Sentieri sicuri nel bosco: nessun agguato nei viaggi lunghi", "-1": "Il bosco non ti guida: più rischio di incontri nei viaggi", "-2": "Le loro erbe non ti vengono vendute, il bosco ti ostacola"}}, {"id": "brace", "name": "Compagnia della Brace", "motto": "Il ferro non mente, gli uomini sì", "seat": "miniere_brace", "desc": "Minatori e fabbri delle Miniere di Brace. Rudi, ridono forte, pagano i debiti. Ogni crollo se lo ricordano per nome.", "wants": "Tenere aperte le gallerie, avere carbone e metallo a buon mercato e nessun padrone sopra.", "rivals": ["mercanti", "custodi"], "allies": ["veglia", "radice"], "tiers": ["Traditore del filone", "Diffidato", "Straniero", "Compagno di turno", "Fratello di fornace"], "perks": {"1": "Riparazione dell'equipaggiamento scontata del 5%", "2": "Affilatura gratuita e sconto del 10% sulle armi", "-1": "Il fabbro chiede il 10% in più per ogni lavoro", "-2": "Niente fabbro, niente forgia, gallerie sbarrate"}}, {"id": "veglia", "name": "Ordine della Veglia", "motto": "I morti dormono, noi no", "seat": "santuario", "desc": "Custodi dei sepolcri al Santuario Spezzato. Gravi, quasi mai ostili. Credono che chi non ascolta i morti finisca per parlare con loro.", "wants": "Che nessun nome venga cancellato dai registri dei morti, e che le tombe violate vengano rinchiuse.", "rivals": ["custodi", "mercanti"], "allies": ["radice", "brace"], "tiers": ["Profanatore", "Sospetto di tombe", "Sconosciuto", "Amico dei defunti", "Fratello della Veglia"], "perks": {"1": "Benedizione che riduce del 5% il danno dei non morti", "2": "Riposo gratuito al santuario e cure ai feriti", "-1": "I loro sacerdoti chiedono offerte doppie", "-2": "Il santuario ti nega riposo e benedizioni"}}, {"id": "barcaioli", "name": "Barcaioli di Salnera", "motto": "L'acqua passa, il debito resta", "seat": "salnera", "desc": "Gente di palude, conosce ogni canale e ogni secca. Diffidenti con chi porta la divisa, generosi con chi paga e non fa domande.", "wants": "Libertà di passaggio sui canali, nessun dazio della Lega e nessuna domanda su cosa trasportano.", "rivals": ["custodi", "mercanti"], "allies": ["radice", "veglia"], "tiers": ["Nemico dell'acqua", "Intruso", "Sconosciuto", "Compagno di barca", "Fratello di canale"], "perks": {"1": "Traghetti nei viaggi lunghi a prezzo ridotto", "2": "Passaggio gratis sui canali e tempo di viaggio ridotto di un giorno", "-1": "Traghetti più cari e tempi più lunghi", "-2": "Nessuna barca ti porta, le paludi diventano trappole"}}], "rumors": [{"id": "cripta_chiusa", "when": {"cleared": "cripta_01"}, "text": "Dicono che dalla Cripta di Vael non salgano più rumori. Poi ti chiedono perché i cani abbaiano ancora verso il fondo.", "region": ["hollowmark", "borgo_senzanome"]}, {"id": "bosco_respira", "when": {"cleared": "bosco_02"}, "text": "Elio dice che il Bosco Torto ha ricominciato a crescere verso l'alto. I guardaboschi non ci credono, e intanto portano la sega.", "region": ["bosco_nero", "hollowmark"]}, {"id": "fogne_pulite", "when": {"cleared": "fogne_03"}, "text": "I barcaioli giurano che l'acqua di Salnera è meno nera. Altri dicono solo che qualcuno ha chiuso la paratoia sbagliata.", "region": ["salnera", "borgo_senzanome"]}, {"id": "miniere_riaperte", "when": {"cleared": "miniere_04"}, "text": "Alla Brace hanno ripreso a battere il ferro. Si sente fino al bosco, la notte, e nessuno sa se sia buon segno.", "region": ["miniere_brace", "bosco_nero"]}, {"id": "gelo_cede", "when": {"cleared": "gelo_05"}, "text": "Il Presidio di Gelo ha messo fuori una bandiera. Un mercante sostiene sia la prima in dieci anni, un altro che sia di un'altra gente.", "region": ["presidio_gelo", "pietrafonda"]}, {"id": "cimitero_quieto", "when": {"cleared": "cimitero_06"}, "text": "Al Borgo Senzanome hanno aperto le porte di notte. Nessuno è morto, e la cosa in paese preoccupa più dei morti.", "region": ["borgo_senzanome", "cripta_vael"]}, {"id": "rocca_tace", "when": {"cleared": "fortezza_07"}, "text": "Dalla Rocca di Vhal non arriva più il canto. I soldati della ronda dicono che il silenzio è peggio, e fanno doppi turni.", "region": ["rocca_vhal", "hollowmark"]}, {"id": "santuario_riapre", "when": {"cleared": "santuario_08"}, "text": "La Veglia ha acceso di nuovo le lampade al santuario. Si dice che ogni luce abbia il nome di un morto, e che manchino quelli cancellati.", "region": ["santuario", "bosco_nero"]}, {"id": "ponte_libero", "when": {"cleared": "ponte_09"}, "text": "Il Ponte dei Dannati si attraversa. Un carrettiere giura che a metà strada ha sentito qualcuno ringraziarlo, e non si è voltato.", "region": ["ponte_dannati", "rocca_vhal"]}, {"id": "trono_vuoto_davvero", "when": {"cleared": "trono_10"}, "text": "Dicono che il Trono sia vuoto, ma Aurelia non esce più dal portone di ferro. Al mercato scommettono su chi si siede per primo.", "region": []}, {"id": "stag_1_inverno", "when": {"season": "inverno"}, "text": "Nel Bosco Torto il gelo spacca i tronchi e i guardaboschi giurano di sentire parlare gli alberi. Io dico che è la corteccia che cede.", "region": ["bosco_nero"]}, {"id": "stag_2_inverno", "when": {"season": "inverno"}, "text": "A Pietrafonda i dazi crescono con la neve, e la Lega dice che è questione di peso. Il peso, però, è sempre il loro.", "region": ["pietrafonda", "hollowmark"]}, {"id": "stag_3_primavera", "when": {"season": "primavera"}, "text": "Con il disgelo le paludi di Salnera si portano via un carro ogni settimana. I barcaioli lo chiamano «affitto di stagione».", "region": ["salnera"]}, {"id": "stag_4_primavera", "when": {"season": "primavera"}, "text": "In primavera le erbe del bosco danno il doppio, dicono i guardaboschi. Costano il triplo, aggiungono gli speziali di Hollowmark.", "region": ["bosco_nero", "hollowmark"]}, {"id": "stag_5_estate", "when": {"season": "estate"}, "text": "D'estate alle Miniere di Brace fa così caldo che i fabbri lavorano di notte. Si dice che il ferro di luna sia migliore.", "region": ["miniere_brace"]}, {"id": "stag_6_estate", "when": {"season": "estate"}, "text": "La Veglia accende falò sul santuario per i morti dell'anno. Chi passa di sera giura di vedere più ombre che fiamme.", "region": ["santuario", "cripta_vael"]}, {"id": "stag_7_autunno", "when": {"season": "autunno"}, "text": "L'autunno porta la nebbia a Borgo Senzanome: ci si perde in piazza. Le donne mettono un lume sul davanzale, per i vivi e per gli altri.", "region": ["borgo_senzanome"]}, {"id": "stag_8_autunno", "when": {"season": "autunno"}, "text": "Al ponte i corvi arrivano a stormi in autunno. Un barcaiolo mi ha detto che contano i passanti, e io ho preso un'altra strada.", "region": ["ponte_dannati", "rocca_vhal"]}, {"id": "custodi_amico", "when": {"rep": {"fazione": "custodi", "min": 1}}, "text": "La Gilda parla bene di te. Marta dice che hai una bella grafia, e per lei è il complimento più alto.", "region": ["hollowmark"]}, {"id": "custodi_fratello", "when": {"rep": {"fazione": "custodi", "min": 2}}, "text": "Dicono che i Custodi ti abbiano dato una chiave. Quale porta apra, non lo sa nessuno. Neppure tu, forse.", "region": ["hollowmark"]}, {"id": "mercanti_amico", "when": {"rep": {"fazione": "mercanti", "min": 1}}, "text": "La Lega ti ha segnato sul libro dei buoni pagatori. Un mercante ha detto che costi meno di un buon mulo.", "region": ["pietrafonda", "hollowmark"]}, {"id": "radice_amico", "when": {"rep": {"fazione": "radice", "min": 1}}, "text": "Gli alberi del Bosco Torto ti lasciano passare. Elio dice che è un modo di salutare, ma io non l'ho mai visto ridere.", "region": ["bosco_nero"]}, {"id": "brace_amico", "when": {"rep": {"fazione": "brace", "min": 1}}, "text": "Alla Brace ti hanno riconosciuto: si dice che il capomastro abbia battuto tre volte sul tavolo. È quasi un brindisi.", "region": ["miniere_brace"]}, {"id": "veglia_amico", "when": {"rep": {"fazione": "veglia", "min": 1}}, "text": "La Veglia ha messo il tuo nome tra quelli da non svegliare. Lo interpreto come un favore.", "region": ["santuario", "cripta_vael"]}, {"id": "barcaioli_amico", "when": {"rep": {"fazione": "barcaioli", "min": 1}}, "text": "A Salnera dicono che hai bevuto con il vecchio dei canali. Chi lo fa, o è degno o è già mezzo affogato.", "region": ["salnera", "borgo_senzanome"]}, {"id": "custodi_nemico", "when": {"rep": {"fazione": "custodi", "min": -1}}, "text": "Viola ha aperto un fascicolo con il tuo nome. Ha scritto «per ora» a margine, e sottolineato.", "region": ["hollowmark"]}, {"id": "mercanti_nemico", "when": {"rep": {"fazione": "mercanti", "min": -1}}, "text": "Alla Lega dicono che sei uno di quelli che pesano con la mano sulla bilancia. Non lo dicono davanti a te.", "region": ["pietrafonda"]}, {"id": "brace_nemico", "when": {"rep": {"fazione": "brace", "min": -2}}, "text": "Alle Miniere ti hanno tolto il posto a tavola. Il capomastro dice che puoi tornare, ma ti serve un nuovo nome.", "region": ["miniere_brace", "hollowmark"]}, {"id": "comm_3_1", "when": {"commissions": 3}, "text": "Si dice che alla Gilda abbiano un nuovo nome in lista. Tre incarichi, e già lo scrivono con l'inchiostro buono.", "region": ["hollowmark"]}, {"id": "comm_6_2", "when": {"commissions": 6}, "text": "In taverna lo chiamano «quello della Gilda». Sei lavori e già qualcuno gli offre da bere, e qualcuno gli augura sfortuna.", "region": ["hollowmark", "pietrafonda"]}, {"id": "comm_10_3", "when": {"commissions": 10}, "text": "Dieci incarichi: un mercante giura di averti visto passare tre volte nello stesso giorno. Non gli credo, ma l'ha detto con rispetto.", "region": []}, {"id": "comm_10_4", "when": {"commissions": 10}, "text": "A Borgo Senzanome i bambini fanno il verso della tua spada. I genitori fingono di sgridarli.", "region": ["borgo_senzanome"]}, {"id": "comm_15_5", "when": {"commissions": 15}, "text": "Quindici incarichi e la Gilda ti manda i lavori che nessuno vuole. Marta dice che è un segno di stima, Viola un altro tipo di segno.", "region": ["hollowmark"]}, {"id": "comm_20_6", "when": {"commissions": 20}, "text": "Venti commissioni compiute: dicono che a Hollowmark qualcuno stia già facendo i conti su quanto ti spetti. Meglio che li faccia in fretta.", "region": []}, {"id": "viandante_salvato", "when": {"flag": "salvato_viandante"}, "text": "Un viandante racconta che qualcuno lo ha tirato fuori dalla neve. Non ricorda il volto, solo che era stanco quanto lui.", "region": ["presidio_gelo", "pietrafonda"]}, {"id": "viandante_poeta", "when": {"flag": "salvato_viandante"}, "text": "A Hollowmark corre una canzone su uno sconosciuto che ha salvato un viandante. Il ritornello cambia a ogni taverna.", "region": ["hollowmark", "borgo_senzanome"]}, {"id": "mercante_tradito", "when": {"flag": "tradito_mercante"}, "text": "A Pietrafonda c'è un mercante che non scrive più lettere. Dice che non gli resta nessuno a cui spedirle.", "region": ["pietrafonda"]}, {"id": "archivio_bruciato", "when": {"flag": "bruciato_archivio"}, "text": "Dicono che l'archivio di Hollowmark bruci ancora, un foglio alla volta. Marta tace e rilega quel che resta.", "region": ["hollowmark", "cripta_vael"]}, {"id": "bandito_risparmiato", "when": {"flag": "risparmiato_bandito"}, "text": "Un bandito è stato visto a Salnera con il pane in mano. Dice che gli è stato regalato, e che non ha ancora capito perché.", "region": ["salnera"]}, {"id": "minatori_aiutati", "when": {"flag": "aiutato_minatori"}, "text": "Alla Brace hanno scolpito un nome sulla trave maestra. Non lo dicono a nessuno, ma i minatori ci appoggiano la mano passando.", "region": ["miniere_brace"]}, {"id": "morti_onorati", "when": {"flag": "onorato_morti"}, "text": "La Veglia lascia una candela accesa sulla tua tomba, dicono. Quando glielo fanno notare, rispondono che è per precauzione.", "region": ["santuario", "cripta_vael"]}, {"id": "morti_sussurri", "when": {"flag": "onorato_morti"}, "text": "A Borgo Senzanome i morti smettono di bussare, la notte. C'è chi lo attribuisce a un forestiero, chi alla stanchezza dei morti.", "region": ["borgo_senzanome"]}, {"id": "taverna_alberi", "when": {"always": true}, "text": "Dicono che gli alberi del Bosco Torto crescano verso il basso per cercare chi li ha tagliati. Io in bosco ci vado solo di giorno.", "region": ["bosco_nero", "hollowmark"]}, {"id": "taverna_ponte", "when": {"always": true}, "text": "Chi attraversa il Ponte dei Dannati non dovrebbe contare i passi. Gli ultimi che l'hanno fatto non sono ancora arrivati.", "region": ["ponte_dannati", "rocca_vhal"]}, {"id": "taverna_legge", "when": {"always": true}, "text": "Una Legge nuova ogni anno, e nessuno ricorda chi la firma. Forse è per questo che il portone di ferro è così alto.", "region": ["hollowmark"]}, {"id": "taverna_vhal", "when": {"always": true}, "text": "La Rocca di Vhal canta di notte, dicono. Io ho sentito solo vento. Ma il vento non conosce le parole.", "region": ["rocca_vhal", "salnera"]}, {"id": "taverna_nomi", "when": {"always": true}, "text": "I nomi cancellati dai registri non spariscono. Si siedono vicino al camino e aspettano che qualcuno li chiami.", "region": []}, {"id": "taverna_locanda", "when": {"always": true}, "text": "Non ordinare la zuppa dopo mezzanotte: se la cuoca non risponde, è meglio non chiedere da dove viene.", "region": ["hollowmark", "borgo_senzanome", "bosco_nero"]}]};
const TAC_NPCS=[{"id": "tiberio", "name": "Tiberio Cantafame", "role": "banditore di voci e merci", "faction": "mercanti", "region": "hollowmark", "phases": ["alba", "giorno", "tramonto"], "look": "Omone con un campanaccio al collo e un carretto di stoffe, voce che copre la piazza.", "bio": "Vende stoffa e notizie, a prezzi diversi. Ha imparato che una voce pagata vale più di una verità regalata.", "greet": ["Niente notizie gratis, forestiero. Qui anche il fiato ha un prezzo.", "Eroe della Gilda, eh? Compri o ascolti? Ascoltare costa meno.", "Il mio cliente migliore! Per te la voce di oggi è in sconto."], "story": [{"id": "voce_in_vendita", "minCleared": 0, "title": "La voce in vendita", "lines": [{"who": "tiberio", "text": "Stoffe, nastri e una voce fresca: sulla strada del bosco si perdono i carri."}, {"who": "eroe", "text": "Quanto per la voce?"}, {"who": "tiberio", "text": "Venti monete, oppure un favore. Scegli tu."}], "choices": [{"label": "Pago le venti monete", "reply": "Bene. I carri spariscono dove il sentiero si stringe, vicino ai tronchi segnati col gesso.", "fx": {"rep": {"mercanti": 1}, "gold": -20, "hpPct": 0, "item": null, "flag": null, "rel": 1}}, {"label": "Accetto il favore", "reply": "Porta un pacco a Salnera quando passi. Poi siamo pari, e ti dico tutto.", "fx": {"rep": {"mercanti": 1}, "gold": 0, "hpPct": 0, "item": null, "flag": null, "rel": 1}}, {"label": "Rifiuto, cerco da solo", "reply": "Come vuoi. Le voci invecchiano in fretta, e anche chi non le compra.", "fx": {"rep": {}, "gold": 0, "hpPct": 0, "item": null, "flag": null, "rel": -1}}]}, {"id": "pacco_salnera", "minCleared": 2, "title": "Il pacco sigillato", "lines": [{"who": "tiberio", "text": "Il pacco è tornato dalla palude con un sigillo diverso. Qualcuno l'ha aperto."}, {"who": "eroe", "text": "Non sono stato io."}, {"who": "tiberio", "text": "Lo so. Ma dentro c'era una lista, e ora mi chiedono conto di quella."}], "choices": [{"label": "Gli consegno la lista che ho copiato", "reply": "Hai copiato... bene, furbo. Mi salvi la pelle, e io non dimentico.", "fx": {"rep": {"mercanti": 2}, "gold": 30, "hpPct": 0, "item": null, "flag": null, "rel": 1}}, {"label": "Dico che l'ha aperto un barcaiolo", "reply": "Un barcaiolo? Mi crederanno, e un'altra famiglia pagherà. Non è bello, ma funziona.", "fx": {"rep": {"mercanti": 1, "barcaioli": -2}, "gold": 40, "hpPct": 0, "item": null, "flag": null, "rel": 0}}, {"label": "Lo lascio affrontare i suoi guai", "reply": "Capisco. Allora un'altra volta niente sconti, e niente voci.", "fx": {"rep": {"mercanti": -1}, "gold": 0, "hpPct": 0, "item": null, "flag": null, "rel": -1}}]}, {"id": "prezzo_silenzio", "minCleared": 5, "title": "Il prezzo del silenzio", "lines": [{"who": "tiberio", "text": "Sai cosa c'era nella lista? Nomi. Cancellati dai registri, uno a uno."}, {"who": "tiberio", "text": "I Custodi mi offrono sessanta monete per tacere. La piazza me ne darebbe di più, in rabbia."}, {"who": "eroe", "text": "E tu cosa vuoi fare?"}, {"who": "tiberio", "text": "Voglio che sia qualcun altro a decidere. Per una volta."}], "choices": [{"label": "Leggila ad alta voce in piazza", "reply": "Allora la leggo. Mi costerà il banco, forse di più. Ma i nomi usciranno.", "fx": {"rep": {"custodi": -3, "mercanti": -1}, "gold": -20, "hpPct": -5, "item": null, "flag": "onorato_morti", "rel": 2}}, {"label": "Vendi il silenzio ai Custodi", "reply": "Sessanta monete e una porta chiusa per sempre. Prendo i soldi, ma non guardarmi in faccia.", "fx": {"rep": {"custodi": 2, "mercanti": 1}, "gold": 60, "hpPct": 0, "item": null, "flag": "tradito_mercante", "rel": -1}}, {"label": "Brucia la lista e basta", "reply": "Cenere. Nessun guadagno, nessun rimorso. Forse è la scelta più vigliacca.", "fx": {"rep": {}, "gold": 0, "hpPct": 0, "item": null, "flag": null, "rel": 0}}]}]}, {"id": "gisla", "name": "Gisla Pellerossa", "role": "incisora di lapidi", "faction": null, "region": "hollowmark", "phases": ["giorno", "tramonto"], "look": "Vecchia con le mani grigie di polvere di pietra e lo scalpello dietro l'orecchio.", "bio": "Incide nomi sui morti da quarant'anni. Ora le chiedono lapidi vuote, e lei le riempie di nascosto, di notte.", "greet": ["Cerchi un lavoro? Io ho solo pietra e polvere.", "Siediti, non mordo. Tra poco la polvere ci entra comunque in gola.", "Eroe! Vieni, ho tenuto da parte una pietra buona per te."], "story": [{"id": "lapide_vuota", "minCleared": 0, "title": "La lapide vuota", "lines": [{"who": "gisla", "text": "Questa lastra è pagata da una famiglia. Mi hanno detto di lasciarla vuota."}, {"who": "eroe", "text": "Vuota? Perché?"}, {"who": "gisla", "text": "Perché il nome non esiste più, dice il registro. Ma io l'ho conosciuto."}], "choices": [{"label": "Pago io la pietra", "reply": "Quindici monete e un nome in più sulla terra. Grazie, ragazzo.", "fx": {"rep": {}, "gold": -15, "hpPct": 0, "item": null, "flag": null, "rel": 1}}, {"label": "Scrivo il nome sul retro", "reply": "Sul retro, dove nessuno guarda. Mi piace come pensi.", "fx": {"rep": {}, "gold": 0, "hpPct": 0, "item": null, "flag": null, "rel": 1}}, {"label": "Non è affar mio", "reply": "Hai ragione. Non è mai affare di nessuno, finché non tocca a noi.", "fx": {"rep": {}, "gold": 0, "hpPct": 0, "item": null, "flag": null, "rel": -1}}]}, {"id": "guardia_alla_porta", "minCleared": 3, "title": "La guardia alla porta", "lines": [{"who": "gisla", "text": "È venuta una guardia a contare le lastre. Tornerà all'alba."}, {"who": "gisla", "text": "Dietro il muro ne ho nascoste nove, tutte con nomi veri."}, {"who": "eroe", "text": "Cosa vuoi che faccia?"}], "choices": [{"label": "Le nascondo nel mio carico", "reply": "Nel tuo carico... Nessuno controlla l'eroe. Sei un angelo con le tasche.", "fx": {"rep": {"custodi": -2}, "gold": 0, "hpPct": 0, "item": null, "flag": null, "rel": 1}}, {"label": "Distraggo la guardia con una bugia", "reply": "Gli dico che c'è un furto al fabbro. Costa fiato e un livido, ma regge.", "fx": {"rep": {}, "gold": 0, "hpPct": -5, "item": null, "flag": null, "rel": 1}}, {"label": "Avviso la guardia, per la taglia", "reply": "Quaranta monete... ecco il prezzo di nove nomi. Spero tu dorma bene.", "fx": {"rep": {"custodi": 2}, "gold": 40, "hpPct": 0, "item": null, "flag": null, "rel": -1}}]}, {"id": "la_lapide_di_tutti", "minCleared": 6, "title": "La lapide di tutti", "lines": [{"who": "gisla", "text": "Ho poco tempo, lo sento nelle mani che tremano."}, {"who": "gisla", "text": "Voglio incidere cento nomi sul muro della piazza, in una notte."}, {"who": "eroe", "text": "È un muro dei Custodi."}, {"who": "gisla", "text": "Appunto. Lo vedranno tutti, e non potranno dire che non c'era."}], "choices": [{"label": "Incido con te tutta la notte", "reply": "Le mani ti sanguineranno. Ma all'alba la piazza leggerà.", "fx": {"rep": {"custodi": -2, "veglia": 2}, "gold": 0, "hpPct": -10, "item": null, "flag": "onorato_morti", "rel": 2}}, {"label": "Pago le guardie perché guardino altrove", "reply": "Quaranta monete per un'ora cieca. Fa meno male, ma nessuna mano è tua.", "fx": {"rep": {"custodi": -1}, "gold": -40, "hpPct": 0, "item": null, "flag": "onorato_morti", "rel": 1}}, {"label": "La convinco a fermarsi", "reply": "Mi fermo. Forse mi hai salvato dal carcere. O dall'unica cosa che contava.", "fx": {"rep": {"custodi": 1}, "gold": 30, "hpPct": 0, "item": null, "flag": null, "rel": -1}}]}]}, {"id": "ruben", "name": "Ruben Cavacorteccia", "role": "eremita dei tronchi", "faction": "radice", "region": "bosco_nero", "phases": ["alba", "giorno", "notte"], "look": "Vecchio con barba di muschio e le mani nodose, cammina a piedi nudi sulle radici.", "bio": "Vive in un tronco cavo e parla con gli alberi che crescono al contrario. Dice che il bosco ricorda chi lo ha ferito.", "greet": ["Passa e non toccare nulla. Il bosco ha buona memoria.", "Un'altra scarpa sulle radici. Almeno ti togli il fango.", "Eccoti, figlio della corteccia. Il bosco mi ha detto che arrivavi."], "story": [{"id": "viandante_nel_fango", "minCleared": 0, "title": "Il viandante nel fango", "lines": [{"who": "ruben", "text": "C'è un uomo sotto le radici, da ieri sera. Respira ancora."}, {"who": "eroe", "text": "Perché non lo tiri fuori?"}, {"who": "ruben", "text": "Perché il bosco lo tiene, e ogni cosa tolta si paga."}], "choices": [{"label": "Lo tiro fuori io, costi quel che costi", "reply": "Hai perso sangue. Ma lui vive, e il bosco ti ha contato nel suo conto.", "fx": {"rep": {"radice": 2}, "gold": 0, "hpPct": -8, "item": null, "flag": "salvato_viandante", "rel": 2}}, {"label": "Gli lascio acqua e erbe e proseguo", "reply": "Un gesto onesto, mezzo. Il bosco se lo ricorderà.", "fx": {"rep": {"radice": 1}, "gold": -10, "hpPct": 0, "item": "erba", "flag": null, "rel": 1}}, {"label": "Prendo il suo zaino e vado", "reply": "Lo zaino era il suo. Il bosco registra anche questo.", "fx": {"rep": {"radice": -2}, "gold": 35, "hpPct": 0, "item": null, "flag": null, "rel": -1}}]}, {"id": "alberi_marcati", "minCleared": 3, "title": "Gli alberi marcati", "lines": [{"who": "ruben", "text": "Qualcuno ha segnato gli alberi vecchi con la vernice rossa."}, {"who": "ruben", "text": "I taglialegna verranno dopodomani. Senza i vecchi, il bosco muore."}, {"who": "eroe", "text": "Chi li manda?"}], "choices": [{"label": "Cancello i segni di notte", "reply": "Una notte di lavoro, ma domani il bosco sarà di nuovo sconosciuto agli uomini.", "fx": {"rep": {"radice": 2, "mercanti": -1}, "gold": 0, "hpPct": -5, "item": null, "flag": null, "rel": 1}}, {"label": "Segnalo a Marta, per vie legali", "reply": "Le carte sono lente. Ma forse lente basterà.", "fx": {"rep": {"custodi": 1}, "gold": 0, "hpPct": 0, "item": null, "flag": null, "rel": 1}}, {"label": "Vendo la mappa dei segni ai taglialegna", "reply": "Una mappa pagata bene. Li hai aiutati a tagliare i più belli.", "fx": {"rep": {"mercanti": 2, "radice": -3}, "gold": 50, "hpPct": 0, "item": null, "flag": null, "rel": -1}}]}, {"id": "il_cuore_del_bosco", "minCleared": 6, "title": "Il cuore del bosco", "lines": [{"who": "ruben", "text": "Il tronco più antico sta morendo. Dentro c'è un seme, ed è l'ultimo."}, {"who": "ruben", "text": "Se lo pianti a nord, il bosco vive. Se lo porti in città, vale una fortuna."}, {"who": "eroe", "text": "E tu cosa vuoi?"}, {"who": "ruben", "text": "Che lo scelga chi ha camminato fin qui."}], "choices": [{"label": "Lo pianto a nord, nella terra nera", "reply": "Il bosco respira. Ti ha dato un nome tra le radici.", "fx": {"rep": {"radice": 3, "mercanti": -1}, "gold": -30, "hpPct": 5, "item": "erba", "flag": "aiutato_minatori", "rel": 2}}, {"label": "Lo porto a Marta, per salvarlo nelle serre", "reply": "Sotto vetro vivrà, ma non sarà più bosco. Una via di mezzo.", "fx": {"rep": {"custodi": 1, "radice": 1}, "gold": 0, "hpPct": 0, "item": null, "flag": null, "rel": 1}}, {"label": "Lo vendo a un mercante di semi", "reply": "Settanta monete. Il bosco ti odierà in silenzio, e io con lui.", "fx": {"rep": {"mercanti": 2, "radice": -3}, "gold": 60, "hpPct": 0, "item": null, "flag": "tradito_mercante", "rel": -1}}]}]}, {"id": "nerio", "name": "Nerio Tre Dita", "role": "bracconiere", "faction": null, "region": "bosco_nero", "phases": ["tramonto", "notte"], "look": "Magro, cappuccio calato e la mano sinistra con tre dita sole, sempre vicina al coltello.", "bio": "Caccia dove non si può e vende dove non si dovrebbe. Conosce ogni trappola del bosco perché le ha messe quasi tutte lui.", "greet": ["Non ti ho visto e tu non hai visto me. Va bene così.", "Hai una faccia che sa tacere. Tienila così.", "Ehi, tu! Se ti serve una pista, sei il solo a cui la vendo a metà."], "story": [{"id": "trappola_sbagliata", "minCleared": 0, "title": "La trappola sbagliata", "lines": [{"who": "nerio", "text": "Mi si è chiusa una tagliola sulla gamba. L'ho messa io, che idiota."}, {"who": "eroe", "text": "Posso aprirla."}, {"who": "nerio", "text": "E poi? Mi consegni alle guardie?"}], "choices": [{"label": "Apro la tagliola e taccio", "reply": "Grazie. Ti devo qualcosa, e di solito non pago.", "fx": {"rep": {}, "gold": 0, "hpPct": -3, "item": null, "flag": null, "rel": 1}}, {"label": "Apro, ma prendo la sua preda", "reply": "Giusto. Cinquanta di cinghiale per la mia gamba. Un patto onesto.", "fx": {"rep": {}, "gold": 25, "hpPct": 0, "item": null, "flag": null, "rel": 0}}, {"label": "Lo lascio lì e avviso la guardia", "reply": "Mi trovi lì quando tornano? Allora mi hai solo allungato la pena.", "fx": {"rep": {"custodi": 1}, "gold": 20, "hpPct": 0, "item": null, "flag": null, "rel": -1}}]}, {"id": "il_carico_marcio", "minCleared": 3, "title": "Il carico marcio", "lines": [{"who": "nerio", "text": "Ho un carico di pelli da portare in città. Domani mi cercano."}, {"who": "nerio", "text": "Fammi passare dal portone con te, e ti do la metà."}, {"who": "eroe", "text": "E se ci fermano?"}], "choices": [{"label": "Lo faccio passare, mi fido di lui", "reply": "Sei stato bravo. La guardia ha guardato te, non il carro. Ecco la tua metà.", "fx": {"rep": {"custodi": -1}, "gold": 30, "hpPct": 0, "item": null, "flag": null, "rel": 1}}, {"label": "Rifiuto, ma gli indico un'altra via", "reply": "Una via più lunga, ma sicura. Mi hai fatto un favore senza chiedere.", "fx": {"rep": {}, "gold": 0, "hpPct": 0, "item": null, "flag": null, "rel": 1}}, {"label": "Lo denuncio al portone", "reply": "Pelli confiscate, una taglia per te. Tre dita non basteranno a scappare.", "fx": {"rep": {"custodi": 2}, "gold": 50, "hpPct": 0, "item": null, "flag": null, "rel": -1}}]}, {"id": "il_bandito_ferito", "minCleared": 6, "title": "Il bandito ferito", "lines": [{"who": "nerio", "text": "Mi hanno preso con la mano nel sacco. Ora sono tuo, eroe."}, {"who": "nerio", "text": "La Gilda dà una taglia, ma io so dove sono nascosti due cercatori dispersi."}, {"who": "eroe", "text": "Mi stai offrendo un baratto?"}], "choices": [{"label": "Lo lascio andare, ma mi dice dove sono", "reply": "Due cercatori vivi, e un ladro libero. Preferisco così.", "fx": {"rep": {"custodi": -1}, "gold": -20, "hpPct": 0, "item": "pozione", "flag": "risparmiato_bandito", "rel": 2}}, {"label": "Lo consegno alla Gilda", "reply": "Cento monete, ma i cercatori restano dispersi. Pesa.", "fx": {"rep": {"custodi": 2}, "gold": 60, "hpPct": 0, "item": null, "flag": null, "rel": -1}}, {"label": "Lo lascio andare senza chiedere nulla", "reply": "Non mi devi niente, quindi non ti dico niente. Così siamo pari.", "fx": {"rep": {}, "gold": 0, "hpPct": 0, "item": null, "flag": "risparmiato_bandito", "rel": 1}}]}]}, {"id": "dolcio", "name": "Fra Dolcio", "role": "sacrestano sopravvissuto", "faction": "veglia", "region": "cripta_vael", "phases": ["alba", "giorno", "tramonto"], "look": "Frate magro con la tonaca bruciata ai bordi, regge una candela anche di giorno.", "bio": "Era l'unico a servire la messa nella chiesa prima del crollo. Resta tra le rovine a custodire il sonno dei morti, e conta ogni pietra caduta.", "greet": ["Non fare rumore. Dormono, e il sonno è l'unica cosa che hanno.", "Entra piano e parla basso. Anche i morti sono permalosi.", "Figlio mio! Ti aspettavo con la candela accesa."], "story": [{"id": "la_candela_spenta", "minCleared": 0, "title": "La candela spenta", "lines": [{"who": "dolcio", "text": "Si è spenta la candela dell'altare. Non succedeva da trent'anni."}, {"who": "eroe", "text": "Si riaccende."}, {"who": "dolcio", "text": "Non con un fiammifero. Serve olio benedetto, e a me è finito."}], "choices": [{"label": "Gli cedo la mia pozione, vale per l'olio", "reply": "Un balsamo fa luce anche così. Che la Veglia ti protegga.", "fx": {"rep": {"veglia": 2}, "gold": 0, "hpPct": 0, "item": null, "flag": null, "rel": 1}}, {"label": "Compro olio dall'emporio e glielo porto", "reply": "Venti monete di olio, e una candela viva. Ti ricordo nelle preghiere.", "fx": {"rep": {"veglia": 1}, "gold": -20, "hpPct": 0, "item": null, "flag": null, "rel": 1}}, {"label": "Gli dico di arrangiarsi", "reply": "Allora la fiamma resterà spenta. Qualcuno ne sentirà la mancanza.", "fx": {"rep": {"veglia": -1}, "gold": 0, "hpPct": 0, "item": null, "flag": null, "rel": -1}}]}, {"id": "il_registro_bruciato", "minCleared": 3, "title": "Il registro bruciato", "lines": [{"who": "dolcio", "text": "Sotto il pavimento c'è l'archivio funerario. Mezzo bruciato, mezzo intatto."}, {"who": "dolcio", "text": "Dentro, i nomi dei sepolti e di chi li ha cancellati."}, {"who": "eroe", "text": "Posso leggerlo?"}], "choices": [{"label": "Lo leggo con lui e copio i nomi", "reply": "Una pagina dopo l'altra. Piano, ma ci siamo. Marta ne sarà fiera.", "fx": {"rep": {"veglia": 1, "custodi": -1}, "gold": 0, "hpPct": -3, "item": null, "flag": null, "rel": 1}}, {"label": "Lo porto subito a Marta", "reply": "Marta ne farà un dossier. Sapevo che tu avresti fatto la cosa giusta.", "fx": {"rep": {"custodi": 1}, "gold": 0, "hpPct": 0, "item": null, "flag": null, "rel": 1}}, {"label": "Lo vendo ai ladri di tombe", "reply": "Sessanta monete, e la memoria dei morti in mani di mercanti. L'hai fatto davvero.", "fx": {"rep": {"veglia": -3}, "gold": 60, "hpPct": 0, "item": null, "flag": null, "rel": -1}}]}, {"id": "la_scelta_dell_archivio", "minCleared": 6, "title": "La scelta dell'archivio", "lines": [{"who": "dolcio", "text": "Il soffitto cede, lo sento. Possiamo salvare l'archivio o i vivi nascosti qui sotto."}, {"who": "dolcio", "text": "Sono tre bambini del borgo. Non ho più tempo per sceglierne uno."}, {"who": "eroe", "text": "Non possiamo fare entrambe le cose?"}], "choices": [{"label": "Salvo i bambini e lascio l'archivio", "reply": "I nomi bruciano. Ma tre voci vivono. Il resto è carta.", "fx": {"rep": {"veglia": 3, "custodi": -1}, "gold": 0, "hpPct": -8, "item": "pozione", "flag": "onorato_morti", "rel": 2}}, {"label": "Salvo l'archivio, i bambini arrivano da soli", "reply": "Qualcuno li aiuterà, spero. L'archivio non si rifà.", "fx": {"rep": {"custodi": 2, "veglia": -2}, "gold": 30, "hpPct": 0, "item": null, "flag": "bruciato_archivio", "rel": -1}}, {"label": "Li porto fuori insieme, a rischio", "reply": "Due viaggi, un crollo e un po' di sangue. Ma tutto è salvo, o quasi.", "fx": {"rep": {"veglia": 2}, "gold": 0, "hpPct": -10, "item": null, "flag": "salvato_viandante", "rel": 2}}]}]}, {"id": "jessa", "name": "Jessa Tarlo", "role": "ladra di tombe", "faction": null, "region": "cripta_vael", "phases": ["tramonto", "notte"], "look": "Giovane con guanti di cuoio e una lanterna a vetro scuro, tasche piene di anelli smussati.", "bio": "Scava dove la Gilda non guarda. Dice di non rubare ai morti, ma di liberare le cose che non servono più.", "greet": ["Questo posto è occupato. Cerca un'altra fossa.", "Ah, tu. Non dire che mi hai visto e ti offro un caffè.", "Sapevo che tornavi! Vieni, ho trovato qualcosa che ti riguarda."], "story": [{"id": "la_porta_murata", "minCleared": 0, "title": "La porta murata", "lines": [{"who": "jessa", "text": "C'è una porta murata dietro l'abside. Ci metto due notti ad aprirla."}, {"who": "eroe", "text": "Cosa speri di trovarci?"}, {"who": "jessa", "text": "Qualcosa che valga più di un anello. Aiutami e dividiamo."}], "choices": [{"label": "La aiuto a scavare", "reply": "Due braccia in più, e una polvere di secoli. Metà a me, metà a te.", "fx": {"rep": {}, "gold": 20, "hpPct": -3, "item": null, "flag": null, "rel": 1}}, {"label": "La convinco a lasciar perdere", "reply": "Mi hai fatto dubitare. Non è facile, ma forse hai ragione.", "fx": {"rep": {}, "gold": 0, "hpPct": 0, "item": null, "flag": null, "rel": 1}}, {"label": "Avverto Fra Dolcio", "reply": "Il frate farà una predica, e io perderò una notte. Ti perdono, forse.", "fx": {"rep": {"veglia": 1}, "gold": 0, "hpPct": 0, "item": null, "flag": null, "rel": -1}}]}, {"id": "la_scatola_di_piombo", "minCleared": 3, "title": "La scatola di piombo", "lines": [{"who": "jessa", "text": "Dentro la porta c'era una scatola di piombo. Dentro, lettere."}, {"who": "jessa", "text": "Lettere firmate da un Custode. Parlano di nomi da togliere, a pagamento."}, {"who": "eroe", "text": "Sono prove."}], "choices": [{"label": "Le porto a Marta", "reply": "Le prendi tu, io non voglio avere a che fare. Ma ricorda chi te le ha date.", "fx": {"rep": {"custodi": -1}, "gold": -10, "hpPct": 0, "item": null, "flag": null, "rel": 2}}, {"label": "Le comprerò io, dammi un prezzo", "reply": "Ottanta monete e sono tue. Per quella cifra, anche i morti tacciono.", "fx": {"rep": {}, "gold": -40, "hpPct": 0, "item": null, "flag": null, "rel": 0}}, {"label": "Le brucio, nessuno le leggerà", "reply": "Un fuoco veloce, e tutto finisce. Lo capisco, anche se mi spiace.", "fx": {"rep": {}, "gold": 0, "hpPct": 0, "item": null, "flag": "bruciato_archivio", "rel": 0}}]}, {"id": "la_trappola_dell_abside", "minCleared": 6, "title": "La trappola dell'abside", "lines": [{"who": "jessa", "text": "Il crollo è stato un tranello. Qualcuno sapeva che saremmo scesi."}, {"who": "jessa", "text": "Ora sono incastrata e sento passi sopra di noi."}, {"who": "eroe", "text": "Resisti, ti tiro fuori."}], "choices": [{"label": "Tengo il passo finché non esce", "reply": "Mi sono presa una pietra sulle costole, ma esco. Mi hai salvato la vita.", "fx": {"rep": {"veglia": 1}, "gold": 0, "hpPct": -10, "item": null, "flag": "salvato_viandante", "rel": 2}}, {"label": "Prendo il bottino e fuggo, ci vediamo fuori", "reply": "Mi hai lasciata lì? Ci rivediamo, ma non come prima. Ti sei arricchito.", "fx": {"rep": {}, "gold": 50, "hpPct": 0, "item": null, "flag": null, "rel": -1}}, {"label": "Chiamo la pattuglia, per pulirci le mani", "reply": "Silvano mi prende senza fatica. Hai pulito la tua coscienza, non la mia.", "fx": {"rep": {"custodi": 2}, "gold": 30, "hpPct": 0, "item": null, "flag": null, "rel": -1}}]}]}, {"id": "ilario", "name": "Ilario Sprango", "role": "becchino", "faction": "veglia", "region": "borgo_senzanome", "phases": ["alba", "giorno", "notte"], "look": "Uomo curvo con la pala sempre sulla spalla e un cappello a larghe falde che nasconde gli occhi.", "bio": "Scava tombe nuove in un camposanto già sventrato. Ha perso il conto delle bare vuote che ha sepolto, e non lo racconta a nessuno.", "greet": ["Se cerchi un posto per dormire, il camposanto è gratis.", "Buongiorno. Meglio dire buongiorno finché si può.", "Vieni, eroe, ti offro il vino del becchino: non è cattivo!"], "story": [{"id": "la_bara_vuota", "minCleared": 0, "title": "La bara vuota", "lines": [{"who": "ilario", "text": "Oggi ho seppellito una bara vuota. Per la quarta volta questa settimana."}, {"who": "eroe", "text": "Chi la riempie?"}, {"who": "ilario", "text": "Nessuno. I morti camminano di notte, e noi ricominciamo ogni giorno."}], "choices": [{"label": "Resto di guardia stanotte", "reply": "Una notte lunga, e quattro cadaveri che tornano. Ti hanno dato un bel da fare.", "fx": {"rep": {"veglia": 1}, "gold": 0, "hpPct": -5, "item": null, "flag": null, "rel": 1}}, {"label": "Gli dò una pozione per le mani", "reply": "Le mani sanguinavano, ora no. Grazie, forestiero.", "fx": {"rep": {"veglia": 1}, "gold": 0, "hpPct": 0, "item": null, "flag": null, "rel": 1}}, {"label": "Dico che non è un mio problema", "reply": "Non lo è fino alla notte in cui ti tocca. Allora lo diventa.", "fx": {"rep": {}, "gold": 0, "hpPct": 0, "item": null, "flag": null, "rel": -1}}]}, {"id": "il_cimitero_di_notte", "minCleared": 3, "title": "Il camposanto di notte", "lines": [{"who": "ilario", "text": "Stanotte ne sono usciti sei. Uno aveva il mio cappello."}, {"who": "ilario", "text": "Qualcuno li richiama con un canto, dalla rocca."}, {"who": "eroe", "text": "Il canto di Vhal."}], "choices": [{"label": "Seguo il canto fino al cancello", "reply": "Ho trovato il punto. Il canto parte da una torre, e dal borgo si vede il bagliore.", "fx": {"rep": {"veglia": 2}, "gold": 0, "hpPct": -5, "item": null, "flag": null, "rel": 1}}, {"label": "Gli compro sale e ferro per le tombe", "reply": "Il sale ferma i passi. Ferro e sale: tutto quel che ci serve.", "fx": {"rep": {"veglia": 1}, "gold": -25, "hpPct": 0, "item": null, "flag": null, "rel": 1}}, {"label": "Gli consiglio di scappare dal borgo", "reply": "Scappare? Dove, scusa. Sono nato qui e muoio qui.", "fx": {"rep": {}, "gold": 0, "hpPct": 0, "item": null, "flag": null, "rel": -1}}]}, {"id": "la_fossa_comune", "minCleared": 6, "title": "La fossa comune", "lines": [{"who": "ilario", "text": "Ho trovato una fossa comune sotto la chiesa. Duecento corpi, nessun nome."}, {"who": "ilario", "text": "Se la apro, i Custodi si arrabbieranno. Se la richiudo, resto complice."}, {"who": "eroe", "text": "Cosa vuoi fare?"}], "choices": [{"label": "Apro la fossa e leggo ogni nome", "reply": "Duecento nomi in tre giorni. I Custodi mi odieranno, ma i morti mi benedicono.", "fx": {"rep": {"veglia": 3, "custodi": -3}, "gold": 0, "hpPct": -8, "item": null, "flag": "onorato_morti", "rel": 2}}, {"label": "Richiudo la fossa e prendo l'oro", "reply": "L'oro era dei morti. Ma pagava tre mesi di pane. Lo accetto.", "fx": {"rep": {"custodi": 1}, "gold": 60, "hpPct": 0, "item": null, "flag": "tradito_mercante", "rel": -1}}, {"label": "Avviso Viola, che indaghi", "reply": "Viola ha preso nota, ci metterà un po'. È un buon compromesso.", "fx": {"rep": {"custodi": 1, "veglia": 1}, "gold": 0, "hpPct": 0, "item": null, "flag": null, "rel": 1}}]}]}, {"id": "mirta", "name": "Mirta Duca", "role": "fabbra vedova", "faction": "brace", "region": "borgo_senzanome", "phases": ["alba", "giorno", "tramonto"], "look": "Donna robusta con un grembiule di cuoio bruciacchiato e le braccia segnate dalle scintille.", "bio": "Batte il ferro per le tombe e le serrature del borgo. Suo marito è morto in miniera, e lei dice che il fuoco è l'unico lavoro onesto.", "greet": ["Il forno è acceso, la pazienza no. Che vuoi?", "Hai le mani pulite, si vede. Ti insegnerei a sporcarle.", "Eroe! Per te il ferro lo faccio a metà prezzo, dai."], "story": [{"id": "serrature_per_le_porte", "minCleared": 0, "title": "Serrature per le porte", "lines": [{"who": "mirta", "text": "Il borgo dorme con le porte sbarrate, e le serrature non bastano."}, {"who": "mirta", "text": "Mi servono quaranta chili di ferro dalle miniere. Nessuno vuole andarci."}, {"who": "eroe", "text": "Dove sono le miniere?"}], "choices": [{"label": "Vado io e le porto il ferro", "reply": "Ecco un coraggioso. Il ferro costa sudore e qualche taglio, ma si può.", "fx": {"rep": {"brace": 2}, "gold": 0, "hpPct": -8, "item": null, "flag": "aiutato_minatori", "rel": 1}}, {"label": "Pago un mulattiere perché lo porti", "reply": "Trenta monete, un viaggio sicuro. Anche questo è aiuto.", "fx": {"rep": {"brace": 1}, "gold": -30, "hpPct": 0, "item": null, "flag": null, "rel": 1}}, {"label": "Dico che le porte tengono già", "reply": "Tengono finché non arriva qualcuno. Poi si vede.", "fx": {"rep": {}, "gold": 0, "hpPct": 0, "item": null, "flag": null, "rel": -1}}]}, {"id": "i_minatori_sepolti", "minCleared": 3, "title": "I minatori sepolti", "lines": [{"who": "mirta", "text": "Dal crollo di Brace sono tornati in quattro. Ne mancano nove."}, {"who": "mirta", "text": "Dicono che dentro si sente battere."}, {"who": "eroe", "text": "Battere come un martello?"}], "choices": [{"label": "Organizzo una squadra di scavo", "reply": "Sono tre giorni di fatica, ma i colpi diventano chiari. Ne troviamo cinque vivi.", "fx": {"rep": {"brace": 3, "custodi": -1}, "gold": -15, "hpPct": -8, "item": "pozione", "flag": "aiutato_minatori", "rel": 2}}, {"label": "Segnalo il crollo ai Custodi", "reply": "Ne ho parlato, aspettiamo. Intanto il battito si fa più debole.", "fx": {"rep": {"custodi": 1}, "gold": 0, "hpPct": 0, "item": null, "flag": null, "rel": 0}}, {"label": "Lascio perdere, sono troppo lontani", "reply": "Sono lontani, hai ragione. Troppo lontani per tutti.", "fx": {"rep": {"brace": -2}, "gold": 0, "hpPct": 0, "item": null, "flag": null, "rel": -1}}]}, {"id": "la_fucina_nera", "minCleared": 6, "title": "La fucina nera", "lines": [{"who": "mirta", "text": "Mi hanno offerto cento monete per forgiare armi per l'esercito di Vhal."}, {"who": "mirta", "text": "Cento monete, un anno di pane. E i morti restano morti."}, {"who": "eroe", "text": "Non puoi."}], "choices": [{"label": "Le propongo un lavoro onesto", "reply": "Le porto un contratto di Marta: ferro per le tombe, a metà ma pulito.", "fx": {"rep": {"brace": 2, "custodi": 1}, "gold": -30, "hpPct": 0, "item": null, "flag": null, "rel": 2}}, {"label": "La lascio decidere, non mi riguarda", "reply": "Cento monete, e forse mi sporco le mani. Decido io, allora.", "fx": {"rep": {"brace": -1}, "gold": 0, "hpPct": 0, "item": null, "flag": null, "rel": -1}}, {"label": "La denuncio a Viola", "reply": "Viola mi rovina la bottega, ma le armi non si fanno. Che bel guadagno.", "fx": {"rep": {"custodi": 2, "brace": -2}, "gold": 40, "hpPct": 0, "item": null, "flag": "tradito_mercante", "rel": -1}}]}]}, {"id": "bepi", "name": "Bepi Remolo", "role": "barcaiolo", "faction": "barcaioli", "region": "salnera", "phases": ["alba", "giorno", "tramonto"], "look": "Uomo largo con un cappello di paglia incerata e una pertica lunga il doppio di lui.", "bio": "Porta gente su una barca piatta lungo i canali di Salnera. Ride spesso, paga mai in anticipo e sa dove le paratoie tengono ancora.", "greet": ["Barca piena, oggi. Ripassa quando la palude ti ha già mangiato.", "Sali pure, ma non toccare il fondo: mi serve intero.", "Eroe! Per te il giro lo faccio anche nelle ore in cui non lavoro."], "story": [{"id": "passaggio_alle_paratoie", "minCleared": 0, "title": "Passaggio alle paratoie", "lines": [{"who": "bepi", "text": "Per le paratoie ci vogliono due ore e una barca che non perda. La mia perde poco."}, {"who": "eroe", "text": "Quanto?"}, {"who": "bepi", "text": "Venti, e porti tu il secchio per svuotarla."}], "choices": [{"label": "Pago venti e svuoto il secchio", "reply": "Un cliente onesto, per una volta. Reggi bene, il secchio.", "fx": {"rep": {"barcaioli": 1}, "gold": -20, "hpPct": 0, "item": null, "flag": null, "rel": 1}}, {"label": "Prometto di pagare al ritorno", "reply": "Al ritorno... Tutti dicono così. Ma ti fido, e già è un favore.", "fx": {"rep": {"barcaioli": 1}, "gold": 0, "hpPct": 0, "item": null, "flag": null, "rel": 0}}, {"label": "Rifiuto e vado a piedi", "reply": "A piedi nel pantano? Buona fortuna, ti rivedo galleggiare.", "fx": {"rep": {}, "gold": 0, "hpPct": -5, "item": null, "flag": null, "rel": -1}}]}, {"id": "il_carico_di_carlotta", "minCleared": 3, "title": "Il carico nascosto", "lines": [{"who": "bepi", "text": "C'è una cassa sotto il fondo della mia barca. Non è mia."}, {"who": "bepi", "text": "Carlotta dice che sono sali, ma pesa troppo."}, {"who": "eroe", "text": "Aprila."}], "choices": [{"label": "Apro la cassa e guardo", "reply": "Dentro, armi e fiale verdi. Qualcuno rifornisce la rocca.", "fx": {"rep": {"barcaioli": 1, "mercanti": -1}, "gold": 0, "hpPct": 0, "item": null, "flag": null, "rel": 1}}, {"label": "Lascio stare, non voglio guai", "reply": "Meglio così, forse. Ma io lo so, e non ci dormo.", "fx": {"rep": {}, "gold": 0, "hpPct": 0, "item": null, "flag": null, "rel": 0}}, {"label": "Gli dico di venderla a un altro", "reply": "Ottanta monete e nessuna domanda. Bel colpo, eroe.", "fx": {"rep": {"mercanti": 1, "barcaioli": -1}, "gold": 40, "hpPct": 0, "item": null, "flag": "tradito_mercante", "rel": -1}}]}, {"id": "la_paratoia_aperta", "minCleared": 6, "title": "La paratoia aperta", "lines": [{"who": "bepi", "text": "Qualcuno ha forzato la paratoia grande. L'acqua sale verso il borgo."}, {"who": "bepi", "text": "Posso chiuderla da solo, ma ci rimetto la barca."}, {"who": "eroe", "text": "E se non la chiudi?"}], "choices": [{"label": "Aiuto a chiuderla, rischio di annegare", "reply": "La barca è rotta, ma il borgo è salvo. Ti devo più di un giro.", "fx": {"rep": {"barcaioli": 3}, "gold": -20, "hpPct": -10, "item": null, "flag": "salvato_viandante", "rel": 2}}, {"label": "Lascio che l'acqua scorra altrove", "reply": "Il borgo si bagna e le case perdono i muri. La palude ringrazia.", "fx": {"rep": {"barcaioli": -2}, "gold": 30, "hpPct": 0, "item": null, "flag": null, "rel": -1}}, {"label": "Pago un'altra barca per aiutarmi", "reply": "Quaranta monete per un secondo paio di mani. Ci riusciamo, a fatica.", "fx": {"rep": {"barcaioli": 2}, "gold": -40, "hpPct": 0, "item": null, "flag": null, "rel": 1}}]}]}, {"id": "carlotta", "name": "Carlotta Zanna", "role": "contrabbandiera", "faction": "mercanti", "region": "salnera", "phases": ["giorno", "tramonto", "notte"], "look": "Donna elegante con un mantello verde cupo e anelli su ogni dito, sorride prima di parlare.", "bio": "Fa passare merci dove le leggi non arrivano. Dice di commerciare, non di rubare, e conta ogni moneta due volte.", "greet": ["Il mio banco è chiuso. Per te, in particolare.", "Hai l'aria di chi ha bisogno di qualcosa. Parliamone.", "Eroe! Entra, che ti faccio un prezzo che non offendo nessuno."], "story": [{"id": "la_merce_in_ritardo", "minCleared": 0, "title": "La merce in ritardo", "lines": [{"who": "carlotta", "text": "Il mio carico doveva arrivare ieri. Sulla strada c'è qualcosa che lo ferma."}, {"who": "eroe", "text": "Cosa trasporti?"}, {"who": "carlotta", "text": "Sale, tela, cose noiose. Ma tu vai a controllare, e io ti pago."}], "choices": [{"label": "Accetto, vado a vedere", "reply": "Venti subito e venti dopo. Un affare tra gentiluomini.", "fx": {"rep": {"mercanti": 1}, "gold": 20, "hpPct": 0, "item": null, "flag": null, "rel": 1}}, {"label": "Chiedo cosa nasconde", "reply": "Nulla che ti riguardi. Ma ti dico un nome: Silvano.", "fx": {"rep": {}, "gold": 0, "hpPct": 0, "item": null, "flag": null, "rel": 0}}, {"label": "Rifiuto, non voglio cose losche", "reply": "Peccato. Avevo un buon lavoro per un eroe.", "fx": {"rep": {"mercanti": -1}, "gold": 0, "hpPct": 0, "item": null, "flag": null, "rel": -1}}]}, {"id": "il_prezzo_della_palude", "minCleared": 3, "title": "Il prezzo della palude", "lines": [{"who": "carlotta", "text": "Ho una cassa per Vhal e una per i Custodi. Non so quale rischi di più."}, {"who": "carlotta", "text": "Fai tu il corriere, e io ti pago bene."}, {"who": "eroe", "text": "Per chi?"}], "choices": [{"label": "Consegno solo a Vhal", "reply": "Un morto che paga... Ha pagato. Cinquanta, tutti puliti.", "fx": {"rep": {"mercanti": 1, "custodi": -2}, "gold": 50, "hpPct": 0, "item": null, "flag": "tradito_mercante", "rel": -1}}, {"label": "Consegno solo ai Custodi", "reply": "Al Custode più vicino, quindi. Una scelta prudente.", "fx": {"rep": {"custodi": 2, "mercanti": -1}, "gold": 30, "hpPct": 0, "item": null, "flag": null, "rel": 0}}, {"label": "Rifiuto e le spiego il rischio", "reply": "Troppo onesto per questo mestiere. Ti rispetto lo stesso.", "fx": {"rep": {}, "gold": 0, "hpPct": 0, "item": null, "flag": null, "rel": 1}}]}, {"id": "il_carico_finale", "minCleared": 6, "title": "Il carico finale", "lines": [{"who": "carlotta", "text": "Mi hanno scoperta. Se mi prendono, cantano i miei fornitori."}, {"who": "carlotta", "text": "Tu sai dove nascondermi, o dove vendermi."}, {"who": "eroe", "text": "Non posso fare entrambe le cose."}], "choices": [{"label": "La nascondo e le procuro un passaggio", "reply": "Una barca, una notte e addio. Ti ricorderò finché avrò un banco.", "fx": {"rep": {"mercanti": 2, "custodi": -2}, "gold": -30, "hpPct": -5, "item": null, "flag": "risparmiato_bandito", "rel": 2}}, {"label": "La consegno ai Custodi per la taglia", "reply": "Cento monete per la mia testa. Almeno hai un buon prezzo.", "fx": {"rep": {"custodi": 2, "mercanti": -3}, "gold": 60, "hpPct": 0, "item": null, "flag": "tradito_mercante", "rel": -1}}, {"label": "Le dico che stasera sparisca da sola", "reply": "Un consiglio gratuito, e il mio commercio in rovina. Grazie, eroe.", "fx": {"rep": {"mercanti": -1}, "gold": 0, "hpPct": 0, "item": null, "flag": null, "rel": 0}}]}]}, {"id": "oddone", "name": "Oddone Ferrante", "role": "ex soldato di guarnigione", "faction": "custodi", "region": "rocca_vhal", "phases": ["alba", "giorno", "tramonto"], "look": "Uomo massiccio con un'armatura ammaccata e uno sguardo che evita le finestre della torre.", "bio": "Era sentinella della rocca quando i canti sono cominciati. Fugge dalla torre da dieci anni, ma torna ogni notte a contare chi non risponde.", "greet": ["Via. Il portone è chiuso, e chi entra non torna.", "Un altro stupido coraggioso. Almeno hai due braccia.", "Eroe! Ero certo che saresti arrivato. Sono solo mezzo pazzo."], "story": [{"id": "l_ultimo_turno", "minCleared": 0, "title": "L'ultimo turno", "lines": [{"who": "oddone", "text": "Il mio turno finiva all'alba. Poi i canti, e nessuno è tornato."}, {"who": "oddone", "text": "Dieci anni che faccio la guardia a una torre vuota."}, {"who": "eroe", "text": "Chi c'era con te?"}], "choices": [{"label": "Gli chiedo i nomi dei compagni", "reply": "Quindici nomi. Li scrivo ogni sera per non dimenticarli.", "fx": {"rep": {"custodi": 1}, "gold": 0, "hpPct": 0, "item": null, "flag": null, "rel": 1}}, {"label": "Lo invito a lasciare la rocca", "reply": "Lasciare... Dove? Questa è casa mia, adesso.", "fx": {"rep": {}, "gold": 0, "hpPct": 0, "item": null, "flag": null, "rel": 0}}, {"label": "Gli dico che sono morti da tempo", "reply": "Lo so. Ma sentirlo da un estraneo fa male.", "fx": {"rep": {}, "gold": 0, "hpPct": 0, "item": null, "flag": null, "rel": -1}}]}, {"id": "la_porta_delle_cantine", "minCleared": 3, "title": "La porta delle cantine", "lines": [{"who": "oddone", "text": "Dalle cantine sale una luce verde. Prima non c'era."}, {"who": "oddone", "text": "Dentro c'è l'armeria, e armi per dieci uomini."}, {"who": "eroe", "text": "Possiamo prenderle."}], "choices": [{"label": "Scendiamo insieme, ma piano", "reply": "Dieci spade e una lanterna. Basterà, forse, per tornare vivi.", "fx": {"rep": {"custodi": 1}, "gold": 0, "hpPct": -8, "item": "pozione", "flag": null, "rel": 2}}, {"label": "Prendo le armi e le vendo", "reply": "Ottanta monete per armi dei morti. Sporche, ma pagano.", "fx": {"rep": {"mercanti": 1, "custodi": -1}, "gold": 60, "hpPct": 0, "item": null, "flag": null, "rel": -1}}, {"label": "Sigillo la porta con ferro e calce", "reply": "Bene. Meglio che i morti restino dove sono.", "fx": {"rep": {"custodi": 1}, "gold": -10, "hpPct": 0, "item": null, "flag": null, "rel": 1}}]}, {"id": "il_peso_della_rocca", "minCleared": 6, "title": "Il peso della rocca", "lines": [{"who": "oddone", "text": "Ho ritrovato il mio comandante. Vive, legato al trono di pietra."}, {"who": "oddone", "text": "Se lo libero, la torre crolla. Se lo lascio, resta schiavo."}, {"who": "eroe", "text": "E i tuoi compagni?"}], "choices": [{"label": "Aiuto Oddone a liberarlo, a costo del crollo", "reply": "Il comandante vive. Hai l'onore di dieci anni, ragazzo.", "fx": {"rep": {"custodi": 3}, "gold": 0, "hpPct": -10, "item": null, "flag": "onorato_morti", "rel": 2}}, {"label": "Lascio il comandante, la rocca va salva", "reply": "La torre resta in piedi. Lui resta in catene, e io ancora qui.", "fx": {"rep": {"custodi": -1}, "gold": 40, "hpPct": 0, "item": null, "flag": null, "rel": -1}}, {"label": "Dico a Oddone di lasciare tutto e fuggire", "reply": "Fuggo? Per la prima volta in dieci anni. Grazie, eroe.", "fx": {"rep": {"custodi": 1}, "gold": 0, "hpPct": 0, "item": null, "flag": "salvato_viandante", "rel": 1}}]}]}, {"id": "sibilla", "name": "Sibilla la Gazza", "role": "eremita ladra", "faction": null, "region": "rocca_vhal", "phases": ["alba", "notte"], "look": "Donna scheletrica con un mantello di piume nere e un sacco che tintinna ad ogni passo.", "bio": "Vive in una torre diroccata e raccoglie ciò che i morti dimenticano. Dice di parlare con le gazze, e le gazze le dicono sempre di più.", "greet": ["Non toccare. Non guardare. Non respirare troppo forte.", "Le gazze ti hanno annunciato. Siediti, anzi, siediti più in là.", "Eccoti! Le mie piume ti conoscono, eroe."], "story": [{"id": "la_gazza_che_parla", "minCleared": 0, "title": "La gazza che parla", "lines": [{"who": "sibilla", "text": "Una gazza mi ha detto un nome. Non so di chi."}, {"who": "eroe", "text": "Quale nome?"}, {"who": "sibilla", "text": "Ancheri. Lo ripete da tre notti."}], "choices": [{"label": "Lo annoto per Marta", "reply": "Annotalo. Se è un cancellato, Marta saprà dirlo.", "fx": {"rep": {"custodi": 1}, "gold": 0, "hpPct": 0, "item": null, "flag": null, "rel": 1}}, {"label": "Le dico che sono sciocchezze", "reply": "Sciocchezze, certo. Come tutto, finché non diventa vero.", "fx": {"rep": {}, "gold": 0, "hpPct": 0, "item": null, "flag": null, "rel": -1}}, {"label": "Le chiedo cosa cerca davvero", "reply": "Cerco qualcuno che mi creda. Quando ti vedo, quasi ci riesco.", "fx": {"rep": {}, "gold": 0, "hpPct": 0, "item": null, "flag": null, "rel": 1}}]}, {"id": "il_sacco_delle_cose_perse", "minCleared": 3, "title": "Il sacco delle cose perse", "lines": [{"who": "sibilla", "text": "Nel sacco ho un anello con un sigillo di Aurelia."}, {"who": "sibilla", "text": "Lo ha perso un soldato morto davanti alla rocca."}, {"who": "eroe", "text": "Un sigillo prezioso."}], "choices": [{"label": "Glielo compro", "reply": "Cinquanta monete e un anello che non mi serve. Affare fatto.", "fx": {"rep": {"custodi": 1}, "gold": -40, "hpPct": 0, "item": null, "flag": null, "rel": 1}}, {"label": "Glielo restituisco al Custode più vicino", "reply": "Un gesto onesto. Ma ne ricaverai poco, io lo so.", "fx": {"rep": {"custodi": 2}, "gold": 0, "hpPct": 0, "item": null, "flag": null, "rel": 1}}, {"label": "Le dico di tenerlo e di tacere", "reply": "Ha capito. Starò zitta, e l'anello resta sotto le piume.", "fx": {"rep": {}, "gold": 0, "hpPct": 0, "item": null, "flag": null, "rel": 0}}]}, {"id": "l_ultimo_volo", "minCleared": 6, "title": "L'ultimo volo", "lines": [{"who": "sibilla", "text": "Le gazze sono sparite stanotte. Qualcuno le ha spaventate."}, {"who": "sibilla", "text": "Dalla torre si sente qualcuno che sale. Tre uomini, armati."}, {"who": "eroe", "text": "Cosa vogliono?"}], "choices": [{"label": "Li affronto, e lei fugge dal retro", "reply": "Ti prendi due ferite, io mi prendo una vita nuova. Grazie.", "fx": {"rep": {}, "gold": 0, "hpPct": -10, "item": "erba", "flag": "risparmiato_bandito", "rel": 2}}, {"label": "Le dico di consegnare il sacco e andare", "reply": "Il sacco è tutto quel che ho. Ma la vita vale di più.", "fx": {"rep": {}, "gold": -30, "hpPct": 0, "item": null, "flag": null, "rel": 0}}, {"label": "Mi tiro da parte, non è affar mio", "reply": "Mi lasci sola. Le gazze ti ricorderanno, anche se io non posso.", "fx": {"rep": {}, "gold": 20, "hpPct": 0, "item": null, "flag": null, "rel": -1}}]}]}, {"id": "orsolo", "name": "Orsolo Brenn", "role": "ex sentinella dei Custodi", "faction": "custodi", "region": "trono_vuoto", "phases": ["alba", "notte"], "look": "Uomo curvo con il mantello grigio strappato e un sigillo di stagno cucito male sul petto.", "bio": "Aveva il turno di guardia alla porta del Trono quando la sala si è svuotata. È fuggito e ci è tornato: non sa dire quale delle due cose sia stata la colpa.", "greet": ["Alla larga. Il sigillo non ti dà il diritto di fare domande.", "Ancora vivo? Siediti pure, il pavimento qui è freddo ma onesto.", "Sei tu. Dammi un attimo, ti scaldo il fuoco come si deve."], "story": [{"id": "orsolo_1", "minCleared": 0, "title": "Il turno abbandonato", "lines": [{"who": "orsolo", "text": "Non guardarmi il sigillo. L'ho tenuto per vergogna, non per onore."}, {"who": "eroe", "text": "Eri di guardia al Trono?"}, {"who": "orsolo", "text": "Per dodici anni. Una notte i seggi hanno smesso di fare ombra, e io sono corso via."}, {"who": "orsolo", "text": "Se mi riconosci, i Custodi mi appendono. Se non mi riconosci, mi basta il fuoco."}], "choices": [{"label": "Non ti ho mai visto", "reply": "Grazie. Tieni questa, è l'unica cosa che mi resta di utile.", "fx": {"rep": {"custodi": -1}, "gold": 0, "hpPct": 5, "item": "erba", "flag": null, "rel": 1}}, {"label": "Dovresti consegnarti", "reply": "Hai ragione. Ma consegnarmi significa non dirti più niente, e io ho ancora qualcosa da dire.", "fx": {"rep": {"custodi": 1}, "gold": 0, "hpPct": 0, "item": null, "flag": null, "rel": 0}}, {"label": "Cosa vale il tuo silenzio?", "reply": "Quaranta monete e il mio buon nome. Il secondo l'ho già perso.", "fx": {"rep": {"custodi": -1}, "gold": 40, "hpPct": 0, "item": null, "flag": null, "rel": -1}}]}, {"id": "orsolo_2", "minCleared": 2, "title": "Il registro dei turni", "lines": [{"who": "orsolo", "text": "Ho tenuto un quaderno di guardia. Orari, volti, chi entrava e chi no."}, {"who": "orsolo", "text": "Sul trono, nelle ultime tre notti, ho segnato un ospite che nessuno ha fatto entrare."}, {"who": "eroe", "text": "Chi era?"}, {"who": "orsolo", "text": "Non aveva volto. La penna scriveva da sola, ed era la mia mano."}], "choices": [{"label": "Dammi il quaderno", "reply": "Eccolo. Se lo porti alla Prima Custode ti sorride, e non è un buon segno.", "fx": {"rep": {"custodi": -1}, "gold": 0, "hpPct": 0, "item": null, "flag": null, "rel": 1}}, {"label": "Tienilo, ci penso io", "reply": "Allora lo cucio dentro il mantello e lo porto con me. Dove vai tu, vado io.", "fx": {"rep": {"custodi": 1}, "gold": 0, "hpPct": 0, "item": null, "flag": null, "rel": 2}}, {"label": "Bruciamolo, è meglio", "reply": "Il fuoco non cancella ciò che hai già visto, ma almeno tace. Sia.", "fx": {"rep": {"custodi": -2}, "gold": 0, "hpPct": 0, "item": null, "flag": null, "rel": 0}}]}, {"id": "orsolo_3", "minCleared": 5, "title": "La porta di pietra", "lines": [{"who": "orsolo", "text": "Domani i Custodi mandano una squadra. Sanno che sono qui."}, {"who": "orsolo", "text": "Mi chiedono di aprire la porta laterale che conoscevo da sentinella."}, {"who": "eroe", "text": "E tu cosa vuoi fare?"}, {"who": "orsolo", "text": "Vorrei tornare al mio posto una volta sola, e decidere io chi passa."}], "choices": [{"label": "Lasciali entrare, è la legge", "reply": "Allora la legge entra, e io esco. Non perdonarmi la schiena voltata.", "fx": {"rep": {"custodi": 3}, "gold": 0, "hpPct": 0, "item": null, "flag": null, "rel": -1}}, {"label": "Aiutalo a fuggire con lui", "reply": "Mi hai dato un'ora di vantaggio. Una vita vera costa di più, ma è un inizio.", "fx": {"rep": {"custodi": -3}, "gold": 0, "hpPct": -5, "item": null, "flag": "risparmiato_bandito", "rel": 2}}, {"label": "Chiedi un compenso ai Custodi", "reply": "Il compenso lo hai preso: cinquanta monete. Io il debito lo pago con le gambe.", "fx": {"rep": {"custodi": 2}, "gold": 50, "hpPct": 0, "item": null, "flag": null, "rel": -1}}]}]}, {"id": "ilvana", "name": "Ilvana Quade", "role": "pellegrina dei nomi", "faction": null, "region": "trono_vuoto", "phases": ["giorno", "tramonto"], "look": "Donna scalza, veste di lana cruda, un fascio di nastri neri annodati al polso.", "bio": "Cammina da anni con un nastro per ogni nome che trova inciso nella pietra. Dice di non cercare giustizia, solo che nessuno resti senza una riga.", "greet": ["Non portare armi accanto ai nomi. Fuori, per favore.", "Il vento qui è sempre contro. Cammina con me, poco.", "Hai tenuto il passo. Ti ho riservato un nastro, per ogni evenienza."], "story": [{"id": "ilvana_1", "minCleared": 0, "title": "Nastri e nomi", "lines": [{"who": "ilvana", "text": "Ogni nastro è un nome. Questo è di un fabbro, questo di un bambino."}, {"who": "eroe", "text": "Dove li trovi?"}, {"who": "ilvana", "text": "Incisi sotto i seggi, nelle crepe. Qualcuno li ha scritti prima di sparire."}, {"who": "ilvana", "text": "Mi serve un nome in più. Il mio, forse, o il tuo."}], "choices": [{"label": "Scrivi il mio, per ora", "reply": "Il tuo è corto, mi basta un nodo. Porta fortuna a chi lo sa tenere.", "fx": {"rep": {}, "gold": 0, "hpPct": 5, "item": null, "flag": null, "rel": 1}}, {"label": "Chiedile un nome vero", "reply": "Non so se è quello giusto, ma ti consegno il più antico che ho. Fa' buon uso.", "fx": {"rep": {}, "gold": 20, "hpPct": 0, "item": "erba", "flag": null, "rel": 1}}, {"label": "Non ho tempo per i nastri", "reply": "Il tempo non te lo toglie nessuno, eppure ti sfugge. Va', va'.", "fx": {"rep": {}, "gold": 0, "hpPct": 0, "item": null, "flag": null, "rel": -1}}]}, {"id": "ilvana_2", "minCleared": 2, "title": "La lista nera", "lines": [{"who": "ilvana", "text": "Ho contato i nomi della sala: ne mancano nove. Nove nastri che non ho."}, {"who": "ilvana", "text": "Vicino al seggio, una lastra è stata scalpellata di fresco."}, {"who": "eroe", "text": "Da chi?"}, {"who": "ilvana", "text": "Da qualcuno che non vuole che si leggano. Sono andati via di notte, lasciando polvere calda."}], "choices": [{"label": "Ricostruiamo i nomi insieme", "reply": "Con il carboncino e la pazienza si fa. Tieni, un po' dei miei viveri per strada.", "fx": {"rep": {"veglia": 1}, "gold": 0, "hpPct": 10, "item": "pozione", "flag": null, "rel": 2}}, {"label": "Lascia perdere, sono pericolosi", "reply": "Mi dai un consiglio di prudenza, e lo accetto. Ma non lo seguirò.", "fx": {"rep": {}, "gold": 0, "hpPct": 0, "item": null, "flag": null, "rel": 0}}, {"label": "Vendi i nomi a chi paga", "reply": "Non li vendo, li metto in salvo. Per quanto vale lo scandalo, hai la moneta che volevi.", "fx": {"rep": {"mercanti": 1}, "gold": 45, "hpPct": 0, "item": null, "flag": null, "rel": -1}}]}, {"id": "ilvana_3", "minCleared": 5, "title": "Il nome sul trono", "lines": [{"who": "ilvana", "text": "Sotto il seggio c'è un nome inciso grande, non l'ho mai visto. Lettere quadrate, antiche."}, {"who": "ilvana", "text": "Se lo legge ad alta voce, qualcosa si sveglia. Se nessuno lo legge, resta sepolto."}, {"who": "eroe", "text": "Che cosa ne pensi tu?"}, {"who": "ilvana", "text": "Penso che i morti meritino di essere nominati, anche quando fa paura."}], "choices": [{"label": "Leggilo, onoriamoli tutti", "reply": "La voce trema, ma regge. Per un istante la sala si fa tiepida, e i nomi respirano.", "fx": {"rep": {"veglia": 2}, "gold": 0, "hpPct": 10, "item": null, "flag": "onorato_morti", "rel": 2}}, {"label": "Non leggerlo, lascia dormire", "reply": "Obbedisco. Sento però gli occhi di nove nomi sulla schiena.", "fx": {"rep": {}, "gold": 0, "hpPct": 0, "item": null, "flag": null, "rel": -1}}, {"label": "Cancellalo, è più sicuro", "reply": "Con la tua mano, non con la mia. Il carbone lo ho tolto per rispetto.", "fx": {"rep": {"custodi": 2}, "gold": 60, "hpPct": -5, "item": null, "flag": "bruciato_archivio", "rel": -1}}]}]}, {"id": "tessa", "name": "Tessa Muschio", "role": "guaritrice della Radice", "faction": "radice", "region": "santuario", "phases": ["alba", "giorno"], "look": "Donna robusta con le mani verdi di linfa e una ghirlanda di edera sulle spalle.", "bio": "Cura i feriti tra le navate invase dalle radici. Dice che l'altare senza frammento fa male a tutto il bosco, e lo cura come un paziente.", "greet": ["Non toccare le radici. Ti conoscono già per l'odore.", "Siediti all'ombra, la ferita la guardo dopo.", "Eccoti, ti avevo preparato un infuso: bevi, non fare la faccia."], "story": [{"id": "tessa_1", "minCleared": 0, "title": "Il paziente di pietra", "lines": [{"who": "tessa", "text": "Questo altare ha un buco dove stava il frammento verde. Ogni notte si allarga."}, {"who": "eroe", "text": "Chi lo ha preso?"}, {"who": "tessa", "text": "Se lo sapessi lo avrei già denunciato. Intanto curo i pellegrini che si sono feriti a cercarlo."}, {"who": "tessa", "text": "Aiutami a portare l'acqua dalla fonte, e ti medico."}], "choices": [{"label": "Porto l'acqua volentieri", "reply": "Sei di buona pasta. Ecco l'erba che avanza, non sprecarla.", "fx": {"rep": {"radice": 1}, "gold": 0, "hpPct": 10, "item": "erba", "flag": null, "rel": 1}}, {"label": "Preferisco pagare, ho fretta", "reply": "Per quaranta monete ti rimetto in piedi. L'acqua la porto io.", "fx": {"rep": {"radice": 0}, "gold": -40, "hpPct": 15, "item": null, "flag": null, "rel": 0}}, {"label": "Non è affare mio", "reply": "Neanche le radici lo erano, eppure sono arrivate fin qui. Buon viaggio.", "fx": {"rep": {"radice": -1}, "gold": 0, "hpPct": 0, "item": null, "flag": null, "rel": -1}}]}, {"id": "tessa_2", "minCleared": 2, "title": "Il viandante nelle radici", "lines": [{"who": "tessa", "text": "Un viandante è rimasto impigliato nelle radici dell'abside. Respira, ma poco."}, {"who": "tessa", "text": "Se lo tiro fuori a forza, la Radice mi toglie la mano. Se lo lascio, muore."}, {"who": "eroe", "text": "Cosa serve?"}, {"who": "tessa", "text": "Una voce estranea che lo chiami per nome, mentre io taglio piano. Funziona una volta su tre."}], "choices": [{"label": "Lo chiamo io, resta calma", "reply": "Funziona. Si sveglia, tossisce, ti sorride. La Radice si ritira di mezzo palmo.", "fx": {"rep": {"radice": 2}, "gold": 0, "hpPct": -5, "item": null, "flag": "salvato_viandante", "rel": 2}}, {"label": "Aspetta, prima i suoi beni", "reply": "Frugo i suoi sacchi come mi dici. Settanta monete e una lettera.", "fx": {"rep": {"radice": -2, "mercanti": 1}, "gold": 60, "hpPct": 0, "item": null, "flag": null, "rel": -1}}, {"label": "Troppo rischioso, andiamo", "reply": "Capisco. Lo accompagnerò io, a modo mio, fino all'alba.", "fx": {"rep": {"radice": -1}, "gold": 0, "hpPct": 0, "item": null, "flag": null, "rel": 0}}]}, {"id": "tessa_3", "minCleared": 5, "title": "Il frammento verde", "lines": [{"who": "tessa", "text": "Ho trovato dove sta il frammento: nel ventre di un albero morto, a est."}, {"who": "tessa", "text": "Se lo restituisco all'altare, la Radice si calma ma il santuario torna a chiudersi ai pellegrini."}, {"who": "tessa", "text": "Se lo lascio dov'è, il bosco resta aperto e ferito."}, {"who": "eroe", "text": "Che peso dai a ciascun danno?"}], "choices": [{"label": "Restituiscilo, la Radice chieda", "reply": "La Radice si placa, la strada si chiude. Mi hai tolto una scelta, e una colpa.", "fx": {"rep": {"radice": 3, "custodi": -1}, "gold": 0, "hpPct": 10, "item": "pozione", "flag": null, "rel": 2}}, {"label": "Lascialo dov'è, il bosco vive", "reply": "Teniamolo aperto, allora. Le ferite del bosco le curo io, per quanto posso.", "fx": {"rep": {"radice": -2}, "gold": 0, "hpPct": 0, "item": null, "flag": "salvato_viandante", "rel": 1}}, {"label": "Vendilo ai mercanti", "reply": "Il frammento passa di mano, l'altare resta nudo. Tieni il denaro, non guardarmi.", "fx": {"rep": {"radice": -3, "mercanti": 2}, "gold": 60, "hpPct": -10, "item": null, "flag": "tradito_mercante", "rel": -1}}]}]}, {"id": "dario", "name": "Dario Sacchi", "role": "mercante di reliquie", "faction": "mercanti", "region": "santuario", "phases": ["giorno", "tramonto"], "look": "Uomo panciuto in giubba color vino, anelli su ogni dito e un carretto carico di cassette.", "bio": "Vende reliquie a chi ha paura e prestiti a chi ne ha ancora di più. Ride spesso, conta sempre, non ricorda mai di aver mentito.", "greet": ["Gli affari sono chiusi per chi ha quella faccia, amico.", "Buongiorno! Qualcosa di prezioso, o solo curiosità?", "Amico mio! Ti tengo da parte il pezzo migliore, davvero."], "story": [{"id": "dario_1", "minCleared": 0, "title": "La reliquia del giorno", "lines": [{"who": "dario", "text": "Dito di santo, autentico. L'ho comprato io stesso da un santo."}, {"who": "eroe", "text": "Un santo vivo?"}, {"who": "dario", "text": "Vivissimo, prima della trattativa. Cento monete, ma per te settanta."}, {"who": "dario", "text": "Sai, è anche un amuleto contro le radici."}], "choices": [{"label": "Compro, ma voglio la ricevuta", "reply": "Ricevuta con timbro e tutto. Ti porta fortuna, o almeno nessuna causa.", "fx": {"rep": {"mercanti": 1}, "gold": -40, "hpPct": 0, "item": "erba", "flag": null, "rel": 1}}, {"label": "Lo scopro e lo smaschero", "reply": "Reliquia o no, il tuo sguardo costa. Tieni, per il disturbo.", "fx": {"rep": {"mercanti": -1}, "gold": 30, "hpPct": 0, "item": null, "flag": null, "rel": -1}}, {"label": "Ti propongo uno scambio", "reply": "Scambio onesto, un'erba medicinale per un racconto vero. Affare.", "fx": {"rep": {"mercanti": 1}, "gold": 0, "hpPct": 5, "item": "erba", "flag": null, "rel": 0}}]}, {"id": "dario_2", "minCleared": 2, "title": "Il carico che scotta", "lines": [{"who": "dario", "text": "Ho un carico da portare a Pietrafonda. Casse sigillate, nessuna domanda."}, {"who": "dario", "text": "I Custodi hanno posto un blocco. Se mi vedi in difficoltà, fai da testimone."}, {"who": "eroe", "text": "Cosa c'è nelle casse?"}, {"who": "dario", "text": "Candele. Candele molto costose, di cera nera, che nessuno dovrebbe accendere."}], "choices": [{"label": "Ti faccio da testimone", "reply": "Un testimone onesto vale oro. Ecco una parte, il resto a destinazione.", "fx": {"rep": {"mercanti": 2, "custodi": -1}, "gold": 40, "hpPct": 0, "item": null, "flag": null, "rel": 1}}, {"label": "Segnalo i sigilli ai Custodi", "reply": "Che peccato per te. A me fanno sapere che c'è un premio.", "fx": {"rep": {"mercanti": -2, "custodi": 2}, "gold": 50, "hpPct": 0, "item": null, "flag": null, "rel": -1}}, {"label": "Non voglio saperne nulla", "reply": "Meglio così, per tutti e due. Ci vediamo, amico, e scordati le candele.", "fx": {"rep": {}, "gold": 0, "hpPct": 0, "item": null, "flag": null, "rel": 0}}]}, {"id": "dario_3", "minCleared": 5, "title": "Il prezzo del favore", "lines": [{"who": "dario", "text": "I Custodi mi hanno preso. Sono qui con una proposta."}, {"who": "dario", "text": "Se ti faccio il nome del mio fornitore, il mio libro sparisce dal registro."}, {"who": "dario", "text": "Il fornitore è un tuo conoscente, e tu l'hai già aiutato una volta."}, {"who": "eroe", "text": "Chi è?"}], "choices": [{"label": "Fa' il nome, proteggi te stesso", "reply": "Me lo dici facile. Il nome lo do, il rimorso lo tieni tu.", "fx": {"rep": {"mercanti": -3, "custodi": 2}, "gold": 60, "hpPct": 0, "item": null, "flag": "tradito_mercante", "rel": -1}}, {"label": "Resta fedele ai tuoi", "reply": "Ti devo la pelle, e la pagherò. Il libro lo brucio io, di notte.", "fx": {"rep": {"mercanti": 3, "custodi": -2}, "gold": -40, "hpPct": 0, "item": null, "flag": "bruciato_archivio", "rel": 2}}, {"label": "Trova un'altra via, garantisco io", "reply": "Una via ci sarebbe. Costa, rende poco, ma ti farà dormire.", "fx": {"rep": {"mercanti": 1}, "gold": 0, "hpPct": 5, "item": "pozione", "flag": null, "rel": 1}}]}]}, {"id": "gavro", "name": "Gavro Ferrante", "role": "caposquadra minatore", "faction": "brace", "region": "miniere_brace", "phases": ["alba", "giorno", "notte"], "look": "Uomo spalluto, faccia nera di fuliggine e un martello da lavoro appeso alla cintura.", "bio": "Guida i turni nelle gallerie dove la fornace non si spegne mai. Parla a voce alta per abitudine, poi si accorge che nessuno ascolta e abbassa il tono.", "greet": ["Fuori dalle gallerie, signore. Qui si lavora, non si cerca lite.", "Il turno finisce all'alba. Vieni, ti offro una gavetta.", "Compare! Siediti sul tronco, ho acqua e pane duro."], "story": [{"id": "gavro_1", "minCleared": 0, "title": "La paga del turno", "lines": [{"who": "gavro", "text": "Da tre settimane il capoturno non ci paga. La fornace sì, quella paga sempre."}, {"who": "eroe", "text": "Chi ha il denaro?"}, {"who": "gavro", "text": "Un agente con la giubba pulita. Dice che è colpa delle Leggi."}, {"who": "gavro", "text": "Se mi porti una cassetta di viveri dal borgo, la squadra ti deve un favore."}], "choices": [{"label": "Porto i viveri subito", "reply": "Brava gente. Aspetta, ti do l'unica cosa che ho: un po' d'acqua dolce e un bacio di fuliggine.", "fx": {"rep": {"brace": 1}, "gold": -30, "hpPct": 5, "item": "erba", "flag": null, "rel": 1}}, {"label": "Pago io, per intero", "reply": "Duecento monete sono troppe, ma le prendo. Il turno stasera canterà.", "fx": {"rep": {"brace": 2}, "gold": -40, "hpPct": 0, "item": null, "flag": "aiutato_minatori", "rel": 2}}, {"label": "Non mi riguarda", "reply": "Capisco, non è il tuo tetto. Ma la fornace non fa distinzioni.", "fx": {"rep": {"brace": -1}, "gold": 0, "hpPct": 0, "item": null, "flag": null, "rel": -1}}]}, {"id": "gavro_2", "minCleared": 2, "title": "Il crollo del pozzo sette", "lines": [{"who": "gavro", "text": "Il pozzo sette ha ceduto con undici dentro. Cinque ancora battono sui sassi."}, {"who": "gavro", "text": "Ho una puntellatura e quattro braccia. Mi mancano due mani e un po' di fiato."}, {"who": "eroe", "text": "Dimmi dove entrare."}, {"who": "gavro", "text": "Da est, col sacco in spalla. La tua pelle bruciata la ricorderò."}], "choices": [{"label": "Scendo con te, subito", "reply": "Cinque su undici vengono su. Nessuno parla, tutti stringono la tua mano.", "fx": {"rep": {"brace": 2}, "gold": 0, "hpPct": -10, "item": "pozione", "flag": "aiutato_minatori", "rel": 2}}, {"label": "Resto fuori a guidare i soccorsi", "reply": "Meglio così, dall'alto serve un occhio freddo. Quattro tornano, uno resta.", "fx": {"rep": {"brace": 1}, "gold": 0, "hpPct": 0, "item": null, "flag": null, "rel": 0}}, {"label": "Lascio perdere, troppo rischioso", "reply": "Hai preso la tua strada. Cinque non vedranno il mattino.", "fx": {"rep": {"brace": -3}, "gold": 0, "hpPct": 0, "item": null, "flag": null, "rel": -1}}]}, {"id": "gavro_3", "minCleared": 5, "title": "Il fuoco della fornace", "lines": [{"who": "gavro", "text": "I Custodi vogliono spegnere la fornace, dicono che richiama i caduti."}, {"who": "gavro", "text": "Se la spegnamo, perdiamo il lavoro e il calore dell'inverno."}, {"who": "gavro", "text": "Se la teniamo, le gallerie battono come un cuore e prima o poi qualcosa si sveglia."}, {"who": "eroe", "text": "Che voto dai?"}], "choices": [{"label": "Spegnetela, la sicurezza prima", "reply": "Con la fornace muore un mestiere. Ma i figli vedranno la primavera, forse.", "fx": {"rep": {"brace": -3, "custodi": 2}, "gold": 0, "hpPct": 10, "item": "pozione", "flag": null, "rel": -1}}, {"label": "Tenetela accesa, stiamo con voi", "reply": "Resterà accesa. Cantiamo a squarciagola finché ci sentono tutti.", "fx": {"rep": {"brace": 3, "custodi": -2}, "gold": -40, "hpPct": 0, "item": null, "flag": "aiutato_minatori", "rel": 2}}, {"label": "Cerchiamo un compromesso", "reply": "Una fornace a metà, a turni. Non piace a nessuno, ma regge.", "fx": {"rep": {"brace": 1, "custodi": 1}, "gold": 0, "hpPct": 5, "item": "erba", "flag": null, "rel": 1}}]}]}, {"id": "nina", "name": "Nina Scorza", "role": "contabile della miniera", "faction": null, "region": "miniere_brace", "phases": ["giorno", "tramonto"], "look": "Giovane donna con gli occhiali storti, un mazzo di chiavi al collo e ditate di inchiostro sul mento.", "bio": "Tiene i libri della miniera da quando il vecchio contabile è sparito. Sa troppo, dorme poco, e ha imparato a scrivere due versioni di ogni cifra.", "greet": ["Il registro è chiuso. Per favore, esca dal mio ufficio.", "Mi serve una pausa. Parla pure, se non ti scoccia.", "Ti ho tenuto da parte un biscotto. Ho pensato a te, oggi."], "story": [{"id": "nina_1", "minCleared": 0, "title": "Due colonne di cifre", "lines": [{"who": "nina", "text": "Ho due registri. Uno per l'agente, uno per me."}, {"who": "eroe", "text": "Perché due?"}, {"who": "nina", "text": "Nel primo i morti sono undici. Nel mio sono ventitré."}, {"who": "nina", "text": "Non so con chi parlare. Tu non sembri di nessuno."}], "choices": [{"label": "Parlami dei ventitré", "reply": "Hanno tutti un nome e un turno. Te li leggo, piano, ad uno ad uno.", "fx": {"rep": {"brace": 1}, "gold": 0, "hpPct": 5, "item": null, "flag": null, "rel": 2}}, {"label": "Dimentica ciò che hai visto", "reply": "Sarebbe più facile. Ma la memoria mi segue anche quando dormo.", "fx": {"rep": {}, "gold": 0, "hpPct": 0, "item": null, "flag": null, "rel": -1}}, {"label": "Posso comprarli per te", "reply": "Il registro non è in vendita, ma ti offro una copia del primo. Venti monete.", "fx": {"rep": {"mercanti": 1}, "gold": -20, "hpPct": 0, "item": null, "flag": null, "rel": 0}}]}, {"id": "nina_2", "minCleared": 2, "title": "La chiave del cassone", "lines": [{"who": "nina", "text": "L'agente ha un cassone con le cifre vere. Io ho una chiave, ma non il coraggio."}, {"who": "nina", "text": "Stanotte lui è a bere. Se vieni con me, apro; se non vieni, resto dietro il vetro."}, {"who": "eroe", "text": "Cosa speri di trovarci?"}, {"who": "nina", "text": "I nomi dei ventitré e le firme che li hanno mandati sotto."}], "choices": [{"label": "Vengo con te, apriamo", "reply": "La serratura scatta. Dentro, un fascicolo che pesa come una pietra tombale.", "fx": {"rep": {"brace": 2}, "gold": 0, "hpPct": -5, "item": null, "flag": null, "rel": 2}}, {"label": "Aspetta, serve un piano", "reply": "Il piano è non fare niente, quindi? Va bene, resto qui un'altra settimana.", "fx": {"rep": {}, "gold": 0, "hpPct": 0, "item": null, "flag": null, "rel": 0}}, {"label": "Il cassone è dei Custodi, avvisali", "reply": "Hai ragione, è la procedura. Ma sai già che nessuno lo aprirà.", "fx": {"rep": {"custodi": 2, "brace": -1}, "gold": 30, "hpPct": 0, "item": null, "flag": null, "rel": -1}}]}, {"id": "nina_3", "minCleared": 5, "title": "Il fascicolo e la fiamma", "lines": [{"who": "nina", "text": "Ho il fascicolo. Con quel che c'è scritto, almeno tre uomini finiscono al palo."}, {"who": "nina", "text": "Ma se lo consegno, la miniera chiude e cento famiglie perdono tutto."}, {"who": "nina", "text": "Se lo brucio, i morti restano senza voce."}, {"who": "eroe", "text": "Che cosa ti pesa di più?"}], "choices": [{"label": "Consegnalo, la verità prima", "reply": "Lo consegno. La miniera chiude per un mese, e nessuno mi saluterà più per strada.", "fx": {"rep": {"custodi": 3, "brace": -2}, "gold": 0, "hpPct": 0, "item": null, "flag": "onorato_morti", "rel": 1}}, {"label": "Bruciamolo, la gente prima", "reply": "Nel fuoco sale un fumo dolciastro. Non riesco a guardarti, scusa.", "fx": {"rep": {"brace": 2, "custodi": -2}, "gold": 50, "hpPct": 0, "item": null, "flag": "bruciato_archivio", "rel": -1}}, {"label": "Teniamolo, poi vediamo", "reply": "Lo cucio nella fodera del mantello. Se un giorno servirà, lo sapremo.", "fx": {"rep": {"custodi": -1}, "gold": 0, "hpPct": 0, "item": "erba", "flag": null, "rel": 1}}]}]}, {"id": "ottavia", "name": "Ottavia Brinati", "role": "sentinella della Veglia", "faction": "veglia", "region": "presidio_gelo", "phases": ["alba", "notte"], "look": "Donna alta con la barba di ghiaccio sul cappuccio, lancia corta e guanti di pelo.", "bio": "Tiene il fuoco di guardia sul bastione dove il gelo si è mangiato metà presidio. Non dorme da giorni, e lo dice con l'orgoglio di chi non sa farne a meno.", "greet": ["Passo e tace. Non è una locanda, qui, e io non sono ospitale.", "Hai il passo giusto. Vieni al fuoco, ma zitto.", "Sei tornato. Te lo dico io che sono felice: ho dimenticato il resto."], "story": [{"id": "ottavia_1", "minCleared": 0, "title": "Il fuoco di guardia", "lines": [{"who": "ottavia", "text": "Il fuoco sul bastione non deve spegnersi. Se si spegne, il gelo sale."}, {"who": "eroe", "text": "Da quanto lo tieni?"}, {"who": "ottavia", "text": "Da quando i cambi non sono arrivati. Qualcuno doveva restare."}, {"who": "ottavia", "text": "Portami legna secca dal magazzino e ti dico dove il suolo si apre."}], "choices": [{"label": "Porto la legna", "reply": "Bravo. Ora attento, il terzo gradino sbocca nel vuoto. Tieni questo.", "fx": {"rep": {"veglia": 1}, "gold": 0, "hpPct": 10, "item": "erba", "flag": null, "rel": 1}}, {"label": "Resto io di guardia al fuoco", "reply": "Per due ore sì, poi no. Ti ringrazio e ti sorveglio a distanza.", "fx": {"rep": {"veglia": 2}, "gold": 0, "hpPct": -5, "item": null, "flag": null, "rel": 2}}, {"label": "Non faccio il facchino", "reply": "Sia come vuoi. Il gelo non chiede permessi, nemmeno a te.", "fx": {"rep": {"veglia": -1}, "gold": 0, "hpPct": 0, "item": null, "flag": null, "rel": -1}}]}, {"id": "ottavia_2", "minCleared": 2, "title": "I nomi sul bastione", "lines": [{"who": "ottavia", "text": "Ogni mattina incido un nome sul bastione, di quelli che non sono tornati."}, {"who": "ottavia", "text": "Ne ho incisi quarantuno. Me ne manca uno, e non ricordo come si chiamava."}, {"who": "eroe", "text": "Chi era?"}, {"who": "ottavia", "text": "Un cadetto, credo. Rideva, ma non so con quale voce."}], "choices": [{"label": "Lo cerchiamo nei registri", "reply": "Non ci sono registri. Ma tu ricordi bene, quindi ti prego di provare.", "fx": {"rep": {"veglia": 1}, "gold": 0, "hpPct": 0, "item": null, "flag": "onorato_morti", "rel": 2}}, {"label": "Incidi pure uno sconosciuto", "reply": "Metti un nome inventato? Lo farò. Almeno qualcuno lo leggerà.", "fx": {"rep": {"veglia": -1}, "gold": 0, "hpPct": 0, "item": null, "flag": null, "rel": 0}}, {"label": "Dimenticalo, serve riposo", "reply": "Il riposo è un lusso che qui non mi concedo. Ma ci penserò, davvero.", "fx": {"rep": {"veglia": 0}, "gold": 0, "hpPct": 5, "item": "pozione", "flag": null, "rel": 0}}]}, {"id": "ottavia_3", "minCleared": 5, "title": "Il cambio che non arriva", "lines": [{"who": "ottavia", "text": "Ho un ordine dalla Veglia: lasciare il presidio entro l'alba e portare via il fuoco."}, {"who": "ottavia", "text": "Ma sotto il gelo ci sono ancora uomini vivi, lo sento battere dal pozzo."}, {"who": "ottavia", "text": "Obbedire significa salvarmi. Restare significa tenere il fuoco per loro."}, {"who": "eroe", "text": "Cosa decidi?"}], "choices": [{"label": "Obbedisci, hai già dato tanto", "reply": "Obbedisco. Mi gira la testa mentre scendo, ma saprò dormire.", "fx": {"rep": {"veglia": 2}, "gold": 0, "hpPct": 10, "item": "pozione", "flag": null, "rel": 0}}, {"label": "Resta, e io resto con te", "reply": "Due al fuoco bastano per una notte. Domani, vedremo il pozzo.", "fx": {"rep": {"veglia": -2}, "gold": 0, "hpPct": -10, "item": null, "flag": "onorato_morti", "rel": 2}}, {"label": "Scendi nel pozzo con una corda", "reply": "Una corda e un'ora. Se rispondono, li tiro su, tutti, uno per uno.", "fx": {"rep": {"veglia": 1}, "gold": -30, "hpPct": -5, "item": "erba", "flag": "salvato_viandante", "rel": 2}}]}]}, {"id": "tano", "name": "Tano il Mozzo", "role": "disertore del presidio", "faction": null, "region": "presidio_gelo", "phases": ["giorno", "tramonto"], "look": "Ragazzone smilzo, mantello di tre taglie più grande, occhi rossi di freddo e di pianto.", "bio": "Era mozzo di carro, poi soldato per costrizione. È fuggito dal presidio durante la prima notte di gelo e adesso vive in una stalla coperta di brina.", "greet": ["Non mi prendere! Non sono io, giuro, mi hanno scambiato!", "Ah, sei tu. Bé, fa freddo, siediti pure.", "Sei l'unico che mi parla senza sputare. Grazie, sul serio."], "story": [{"id": "tano_1", "minCleared": 0, "title": "La stalla di brina", "lines": [{"who": "tano", "text": "Ho scappato senza dire niente. Il sergente era già bianco di ghiaccio."}, {"who": "eroe", "text": "Eri di guardia?"}, {"who": "tano", "text": "Al cancello est. Sentivo il suolo parlare, e poi aprirsi."}, {"who": "tano", "text": "Ho fame, ho freddo e non ho più un nome da difendere."}], "choices": [{"label": "Ti porto da mangiare", "reply": "Non so come ringraziarti. Pane e formaggio, il paradiso è fatto così.", "fx": {"rep": {"veglia": 0}, "gold": -20, "hpPct": 0, "item": null, "flag": null, "rel": 2}}, {"label": "Ti consegno alla Veglia", "reply": "Allora non mi consegni, mi condanni. Ma capisco che è la legge.", "fx": {"rep": {"veglia": 2}, "gold": 20, "hpPct": 0, "item": null, "flag": null, "rel": -1}}, {"label": "Ti lascio in pace, tienilo per te", "reply": "Un giorno qualcuno si ricorderà che sei passato di qua senza far rumore.", "fx": {"rep": {}, "gold": 0, "hpPct": 0, "item": null, "flag": "risparmiato_bandito", "rel": 1}}]}, {"id": "tano_2", "minCleared": 2, "title": "La lettera da consegnare", "lines": [{"who": "tano", "text": "Ho una lettera che il sergente mi diede prima di congelarsi. Doveva arrivare a Pietrafonda."}, {"who": "tano", "text": "Ma io non so leggere, e la paura mi dice di non aprirla."}, {"who": "eroe", "text": "Chi è il destinatario?"}, {"who": "tano", "text": "Una donna, forse la sua. Magari parla di un tesoro, o di un funerale."}], "choices": [{"label": "La apro e la leggo a voce alta", "reply": "Parla di una figlia, di una promessa. Tano piange come un bambino.", "fx": {"rep": {"veglia": 1}, "gold": 0, "hpPct": 5, "item": null, "flag": "onorato_morti", "rel": 2}}, {"label": "La porto io a Pietrafonda", "reply": "Grazie davvero. Ora sono più leggero, e meno solo.", "fx": {"rep": {"veglia": 0}, "gold": 0, "hpPct": 0, "item": "erba", "flag": null, "rel": 1}}, {"label": "La vendo, è carta buona", "reply": "Una lettera si compra e si vende. Ma lui ti guarda come un cane bastonato.", "fx": {"rep": {"mercanti": 1, "veglia": -1}, "gold": 40, "hpPct": 0, "item": null, "flag": null, "rel": -1}}]}, {"id": "tano_3", "minCleared": 5, "title": "La scelta del mozzo", "lines": [{"who": "tano", "text": "I soldati della Veglia mi hanno trovato. Dicono che posso scegliere."}, {"who": "tano", "text": "O torno al presidio e finisco il turno, o mi lasciano partire a mani vuote."}, {"who": "tano", "text": "Ma se parto, il mio posto resterà vuoto di notte. E io lo so che qualcosa vi entra."}, {"who": "eroe", "text": "Cosa ti dice il cuore?"}], "choices": [{"label": "Resta al presidio, e io ti aiuto", "reply": "Allora resto. Con te accanto le mani non tremano, forse.", "fx": {"rep": {"veglia": 2}, "gold": 0, "hpPct": -5, "item": null, "flag": "risparmiato_bandito", "rel": 2}}, {"label": "Parti, hai già dato abbastanza", "reply": "Parto verso sud, con la tua benedizione e la mia colpa.", "fx": {"rep": {"veglia": -2}, "gold": 0, "hpPct": 5, "item": "pozione", "flag": null, "rel": 0}}, {"label": "Parti, ma lasciami la tua sciarpa", "reply": "Una sciarpa lisa, la tengo per ricordo. Scappare non è sempre un tradimento.", "fx": {"rep": {"veglia": -1}, "gold": 0, "hpPct": 0, "item": null, "flag": "salvato_viandante", "rel": 1}}]}]}, {"id": "mara", "name": "Mara Remo", "role": "barcaiola della gola", "faction": "barcaioli", "region": "ponte_dannati", "phases": ["alba", "giorno", "tramonto"], "look": "Donna asciutta, trecce legate con cordami, remo di frassino sempre a portata di mano.", "bio": "Traghetta chi non osa il ponte, dal fondo della gola. Conosce la corrente come un lutto, e parla del fiume come se fosse un parente scomodo.", "greet": ["La barca è piena. Anche domani, e dopodomani.", "Sali pure, ma scalzo: bagni e cuoio non vanno d'accordo.", "Eccoti! Ti faccio sedere a prua, dove si vede meglio."], "story": [{"id": "mara_1", "minCleared": 0, "title": "Il traghetto di mezzanotte", "lines": [{"who": "mara", "text": "Il ponte è chiuso da dieci giorni. Io passo una barca ogni due ore."}, {"who": "eroe", "text": "Quanto costa?"}, {"who": "mara", "text": "Dieci monete a testa. Cinque per i bambini. Gratis per chi non ha più niente."}, {"who": "mara", "text": "Dimmi tu in quale categoria stai."}], "choices": [{"label": "Pago il prezzo pieno", "reply": "Dieci monete e un grazie. Ti porto fino alla riva e un po' più in là.", "fx": {"rep": {"barcaioli": 1}, "gold": -10, "hpPct": 5, "item": null, "flag": null, "rel": 1}}, {"label": "Non ho niente, ma ti aiuto a remare", "reply": "Remi bene per essere un cittadino. Questo giro è gratis.", "fx": {"rep": {"barcaioli": 2}, "gold": 0, "hpPct": -5, "item": null, "flag": null, "rel": 2}}, {"label": "Il ponte è pubblico, non pago", "reply": "Il ponte è pubblico finché regge. Qui, il fiume mi ascolta, e tu no.", "fx": {"rep": {"barcaioli": -2}, "gold": 0, "hpPct": 0, "item": null, "flag": null, "rel": -1}}]}, {"id": "mara_2", "minCleared": 2, "title": "La barca dei profughi", "lines": [{"who": "mara", "text": "Una famiglia con un bambino malato aspetta sulla sponda sinistra. Il fiume è alto."}, {"who": "mara", "text": "Se parto, rischio la barca. Se non parto, il bambino non passa la notte."}, {"who": "eroe", "text": "Ti serve altro?"}, {"who": "mara", "text": "Un secondo remo e un lume ben acceso. Ti basta per salire?"}], "choices": [{"label": "Salgo, remiamo insieme", "reply": "La barca ondeggia ma regge. Dall'altra parte, qualcuno piange di sollievo.", "fx": {"rep": {"barcaioli": 2}, "gold": 0, "hpPct": -10, "item": null, "flag": "salvato_viandante", "rel": 2}}, {"label": "Ti aiuto con una pozione per il bambino", "reply": "La pozione lo fa dormire, il resto lo fa il fiume. Un po' costoso ma buono.", "fx": {"rep": {"barcaioli": 1}, "gold": -40, "hpPct": 0, "item": null, "flag": "salvato_viandante", "rel": 1}}, {"label": "Non partire, è troppo pericoloso", "reply": "Hai ragione. Sulla riva il bambino aspetta e io con lui.", "fx": {"rep": {"barcaioli": -1}, "gold": 0, "hpPct": 0, "item": null, "flag": null, "rel": -1}}]}, {"id": "mara_3", "minCleared": 5, "title": "Il peso del fiume", "lines": [{"who": "mara", "text": "Un uomo con la giubba dei Custodi mi offre cento monete per passare di notte, senza registro."}, {"who": "mara", "text": "Dice che serve a una missione importante. Io sento odore di fuga."}, {"who": "eroe", "text": "Cosa trasporta?"}, {"who": "mara", "text": "Casse sigillate, pesanti, che battono come pensieri."}], "choices": [{"label": "Rifiuta, non voglio sapere", "reply": "Rifiuto. L'uomo se ne va minacciando, ma il fiume mi ha già protetto.", "fx": {"rep": {"barcaioli": 2, "custodi": -1}, "gold": 0, "hpPct": 0, "item": null, "flag": null, "rel": 1}}, {"label": "Accetta e dividi i soldi", "reply": "Accetto, divido i cento in due. La coscienza costa poco, a volte.", "fx": {"rep": {"barcaioli": -2, "custodi": 1}, "gold": 60, "hpPct": 0, "item": null, "flag": "tradito_mercante", "rel": -1}}, {"label": "Traghettali e avvisa i Custodi", "reply": "Li passo, poi corro ad avvisare. Non mi chiedere come mi sento.", "fx": {"rep": {"custodi": 2, "barcaioli": -1}, "gold": 40, "hpPct": -5, "item": null, "flag": "onorato_morti", "rel": 0}}]}]}, {"id": "efrem", "name": "Efrem il Cieco", "role": "profugo con lanterna", "faction": null, "region": "ponte_dannati", "phases": ["giorno", "notte"], "look": "Vecchio con un panno grigio sugli occhi, una lanterna spenta legata alla cintura.", "bio": "Era cantore al servizio di un signore caduto, ora cammina con la colonna dei profughi. Dice di vedere meglio di prima, perché il buio gli ha insegnato a contare.", "greet": ["Chi parla? Se hai un'arma, allontanala dal mio fianco.", "Un viandante con passo leggero. Siediti, se vuoi.", "La voce la riconosco: sei tu. Ho una canzone per te."], "story": [{"id": "efrem_1", "minCleared": 0, "title": "La lanterna spenta", "lines": [{"who": "efrem", "text": "Porto una lanterna che non accendo da anni. Mi ricorda dove sono stato."}, {"who": "eroe", "text": "Perché non la accendi?"}, {"who": "efrem", "text": "Perché so già la strada. Ma quando un bambino ha paura, la accendo per lui."}, {"who": "efrem", "text": "Hai paura tu? Sentirai la luce se serve."}], "choices": [{"label": "Sì, un po'", "reply": "La accendo. Un cerchio di calore, un canto sottovoce. Passa tutto.", "fx": {"rep": {}, "gold": 0, "hpPct": 10, "item": null, "flag": null, "rel": 2}}, {"label": "No, non ho paura", "reply": "Meglio così. Eppure ti tengo d'occhio, perché la voce tradisce.", "fx": {"rep": {}, "gold": 0, "hpPct": 0, "item": null, "flag": null, "rel": 0}}, {"label": "Dammi la lanterna, serve a me", "reply": "Non è in vendita, ma ti presto la luce per una notte. Poi me la riporti.", "fx": {"rep": {}, "gold": 0, "hpPct": 0, "item": "erba", "flag": null, "rel": -1}}]}, {"id": "efrem_2", "minCleared": 2, "title": "Il canto al ponte", "lines": [{"who": "efrem", "text": "Vorrei cantare per i profughi che aspettano. Ma la voce mi manca, e non ho più la gola."}, {"who": "eroe", "text": "Cosa ti serve?"}, {"who": "efrem", "text": "Qualcuno che mi accompagni, anche solo con le mani. Un ritmo, un respiro."}, {"who": "efrem", "text": "Se la colonna si calma, magari passa prima. O magari no, ma almeno sarà serena."}], "choices": [{"label": "Batto il ritmo con te", "reply": "Il canto sale, trema, regge. Cento volti si voltano e smettono di piangere.", "fx": {"rep": {"barcaioli": 1}, "gold": 0, "hpPct": 10, "item": null, "flag": "onorato_morti", "rel": 2}}, {"label": "Ti pago per cantare", "reply": "Una moneta e un canto, tanto vale il mestiere. Ma sentirai la differenza.", "fx": {"rep": {}, "gold": -20, "hpPct": 0, "item": null, "flag": null, "rel": 0}}, {"label": "Non è il momento, c'è paura", "reply": "Hai ragione, la paura non ama i canti. Sarà per un'altra notte.", "fx": {"rep": {}, "gold": 0, "hpPct": 0, "item": null, "flag": null, "rel": -1}}]}, {"id": "efrem_3", "minCleared": 5, "title": "Il debito del cantore", "lines": [{"who": "efrem", "text": "Un uomo è venuto a trovarmi. Dice di essere il mio antico signore, tornato dal buio."}, {"who": "efrem", "text": "Mi chiede di cantare per lui, una sola volta. In cambio, la colonna passa il ponte."}, {"who": "efrem", "text": "Ma la sua voce non è viva, e io lo sento."}, {"who": "eroe", "text": "Che cosa fai?"}], "choices": [{"label": "Canta per lui, salva la colonna", "reply": "Canto. Sento il ghiaccio salirmi alla gola. La colonna passa, io resto qui.", "fx": {"rep": {"barcaioli": -1}, "gold": 0, "hpPct": -10, "item": "pozione", "flag": "salvato_viandante", "rel": 2}}, {"label": "Rifiuta, non vale la tua anima", "reply": "Rifiuto. L'uomo svanisce nella foschia, e il ponte resta chiuso.", "fx": {"rep": {"barcaioli": 1}, "gold": 0, "hpPct": 0, "item": null, "flag": "onorato_morti", "rel": 1}}, {"label": "Chiedi a Mara di aiutarti", "reply": "Mara e i suoi barcaioli ci traghettano lontano. Non è una vittoria, ma una fuga bella.", "fx": {"rep": {"barcaioli": 3}, "gold": -40, "hpPct": 0, "item": null, "flag": null, "rel": 2}}]}]}, {"id": "bettina", "name": "Bettina Oste", "role": "oste del Gallo Zoppo", "faction": "mercanti", "region": "pietrafonda", "phases": ["giorno", "tramonto", "notte"], "look": "Donna rotonda con il grembiule macchiato di vino, risata sonora e un mestolo sempre in mano.", "bio": "Gestisce la locanda dei carrettieri dove passano tutte le voci della via orientale. Sa tutto di tutti e finge di non saper niente di nessuno.", "greet": ["Se vuoi mangiare, paghi prima. Se vuoi litigare, fuori.", "Sedete pure, c'è zuppa e c'è pane. Mi raccomando le mance.", "Tesoro! Per te c'è sempre un posto, e un bicchiere offerto."], "story": [{"id": "bettina_1", "minCleared": 0, "title": "La zuppa del giorno", "lines": [{"who": "bettina", "text": "Zuppa di fagioli e cipolla, e un boccale che non si lamenta. Cinque monete."}, {"who": "eroe", "text": "Che voci girano?"}, {"who": "bettina", "text": "Troppe. Un carro bruciato a nord, una pattuglia che non torna."}, {"who": "bettina", "text": "Se mangi con calma, ti racconto il resto."}], "choices": [{"label": "Mangio e ascolto", "reply": "Le voci costano meno del pane. Ti dico dove stare attento stanotte.", "fx": {"rep": {"mercanti": 1}, "gold": -5, "hpPct": 10, "item": null, "flag": null, "rel": 1}}, {"label": "Pago due volte, voglio sapere", "reply": "Il doppio ti compra la verità. La pattuglia è stata vista al Ponte, di notte.", "fx": {"rep": {"mercanti": 1}, "gold": -30, "hpPct": 0, "item": null, "flag": null, "rel": 0}}, {"label": "Non ho fame, grazie", "reply": "Se cambi idea, la zuppa è tiepida fino all'alba.", "fx": {"rep": {}, "gold": 0, "hpPct": 0, "item": null, "flag": null, "rel": 0}}]}, {"id": "bettina_2", "minCleared": 2, "title": "Il conto del cliente", "lines": [{"who": "bettina", "text": "Un carrettiere ha lasciato un sacco in pegno e non è tornato. Dentro c'è qualcosa che brilla."}, {"who": "bettina", "text": "Se lo apro, rompo la parola. Se non lo apro, resto con il dubbio."}, {"who": "eroe", "text": "Cosa temi?"}, {"who": "bettina", "text": "Che sia roba rubata. E che il padrone venga a riprendersela con gli amici."}], "choices": [{"label": "Apriamolo insieme", "reply": "Dentro, un anello d'argento e una lettera. L'anello è dei Custodi, e la lettera è peggio.", "fx": {"rep": {"custodi": -1, "mercanti": 0}, "gold": 0, "hpPct": 0, "item": null, "flag": null, "rel": 2}}, {"label": "Consegniamolo ai Custodi", "reply": "Allora te lo affido. Sono sollevata, ma l'oste muore di scrupoli.", "fx": {"rep": {"custodi": 2, "mercanti": -1}, "gold": 30, "hpPct": 0, "item": null, "flag": null, "rel": 0}}, {"label": "Teniamolo noi, dividiamo", "reply": "Un po' per me, un po' per te. L'onestà è un vizio da ricchi.", "fx": {"rep": {"mercanti": 1}, "gold": 50, "hpPct": 0, "item": null, "flag": "tradito_mercante", "rel": -1}}]}, {"id": "bettina_3", "minCleared": 5, "title": "La notte del Gallo Zoppo", "lines": [{"who": "bettina", "text": "Stasera la locanda è piena. Dentro, due uomini che non bevono e mi guardano."}, {"who": "bettina", "text": "Uno è del Consorzio dei mercanti, l'altro è dei Custodi. Vogliono lo stesso nome."}, {"who": "bettina", "text": "Se parlo, uno mi paga e l'altro mi brucia la casa."}, {"who": "eroe", "text": "Che nome?"}], "choices": [{"label": "Dai il nome ai Custodi", "reply": "Il nome vola, la locanda resta in piedi. Ma domani qualcuno non mi saluterà più.", "fx": {"rep": {"custodi": 3, "mercanti": -3}, "gold": 40, "hpPct": 0, "item": null, "flag": "tradito_mercante", "rel": -1}}, {"label": "Dai il nome ai mercanti", "reply": "I mercanti mi pagano e mi proteggono. Cosa farò di una coscienza sporca?", "fx": {"rep": {"mercanti": 3, "custodi": -3}, "gold": 60, "hpPct": 0, "item": null, "flag": "tradito_mercante", "rel": -1}}, {"label": "Non dare nulla, ci penso io", "reply": "Mi fido di te. Gli uomini se ne vanno con la coda tra le gambe.", "fx": {"rep": {"mercanti": -1, "custodi": -1}, "gold": -30, "hpPct": 5, "item": "pozione", "flag": null, "rel": 2}}]}]}, {"id": "cosimo", "name": "Cosimo Ruote", "role": "carrettiere", "faction": null, "region": "pietrafonda", "phases": ["alba", "giorno"], "look": "Uomo largo di spalle, cappello di paglia, mani come badili e un mulo di nome Pazienza.", "bio": "Fa la spola tra Pietrafonda e le miniere da vent'anni. Ha un carico da consegnare ad ogni stagione, e una storia per ogni rotta.", "greet": ["Il carro non è un taxi, e tu non sei il mio cliente.", "Salta su, ma non toccare il sacco di sinistra.", "Amico! Il mulo ti ha riconosciuto, e fa il difficile con tutti."], "story": [{"id": "cosimo_1", "minCleared": 0, "title": "Il carico del mattino", "lines": [{"who": "cosimo", "text": "Sacchi di sale, botti di sego e un baule che non devo aprire."}, {"who": "eroe", "text": "Di chi è il baule?"}, {"who": "cosimo", "text": "Non lo so, e non lo voglio sapere. Pago io, in cambio di silenzio."}, {"who": "cosimo", "text": "Se mi aiuti a caricare, ti porto per metà strada."}], "choices": [{"label": "Carico e non chiedo", "reply": "Metà strada con te è meglio che tutta da solo. Il mulo ti ringrazia.", "fx": {"rep": {}, "gold": 0, "hpPct": 0, "item": "erba", "flag": null, "rel": 1}}, {"label": "Guardo nel baule", "reply": "Tu apri, io non ho visto. Dentro c'è una pila di fogli annerita.", "fx": {"rep": {}, "gold": 0, "hpPct": 0, "item": null, "flag": null, "rel": 0}}, {"label": "Rifiuto, non mi fido", "reply": "Allora vai a piedi. La strada non è lunga, ma è stretta.", "fx": {"rep": {}, "gold": 0, "hpPct": 0, "item": null, "flag": null, "rel": -1}}]}, {"id": "cosimo_2", "minCleared": 2, "title": "La ruota rotta", "lines": [{"who": "cosimo", "text": "A metà strada una ruota è saltata. Il carico è fermo, e la sera scende."}, {"who": "cosimo", "text": "Se lo lascio, i predoni lo trovano. Se lo scarico, lo perdo in tempo."}, {"who": "eroe", "text": "Posso aiutare?"}, {"who": "cosimo", "text": "Una mano per tenere il carro e una per il martello. Forse un'ora, forse due."}], "choices": [{"label": "Ti aiuto con la ruota", "reply": "In un'ora il carro riparte. Mi stringi la mano, e il mulo ti annusa il mantello.", "fx": {"rep": {"barcaioli": 1}, "gold": 0, "hpPct": -5, "item": null, "flag": "salvato_viandante", "rel": 2}}, {"label": "Resto di guardia ai sacchi", "reply": "Meglio un occhio fermo che due mani in fretta. Grazie, davvero.", "fx": {"rep": {}, "gold": 0, "hpPct": 0, "item": null, "flag": null, "rel": 1}}, {"label": "Compro il carico, lo porto io", "reply": "Il carico vale cento, ma per te cinquanta. Non so se fidarmi di me.", "fx": {"rep": {"mercanti": 1}, "gold": -40, "hpPct": 0, "item": "pozione", "flag": null, "rel": 0}}]}, {"id": "cosimo_3", "minCleared": 5, "title": "Il fascio dei fogli", "lines": [{"who": "cosimo", "text": "Il baule contiene registri della Gilda, mandati da qualcuno per essere bruciati."}, {"who": "cosimo", "text": "Se li consegno, il mittente mi fa sparire. Se li brucio, nessuno saprà mai."}, {"who": "cosimo", "text": "Se li tengo, il baule pesa sulla coscienza."}, {"who": "eroe", "text": "Che cosa vuoi fare?"}], "choices": [{"label": "Bruciamoli, meglio il silenzio", "reply": "Il fuoco li prende in un attimo. La cenere sa di carta vecchia e di paura.", "fx": {"rep": {"custodi": -1}, "gold": 40, "hpPct": 0, "item": null, "flag": "bruciato_archivio", "rel": -1}}, {"label": "Consegnali a Marta, in segreto", "reply": "Marta li custodirà. La strada è lunga, ma se ci vai tu non temo.", "fx": {"rep": {"custodi": 1}, "gold": 0, "hpPct": -5, "item": "pozione", "flag": "onorato_morti", "rel": 2}}, {"label": "Venderli ai mercanti", "reply": "I mercanti pagano bene, e io ho un mulo da mantenere.", "fx": {"rep": {"mercanti": 2, "custodi": -2}, "gold": 60, "hpPct": 0, "item": null, "flag": "tradito_mercante", "rel": -1}}]}]}];
function tacSoc(tm){ if(!tm.soc||typeof tm.soc!=="object") tm.soc={}; const s=tm.soc; if(!s.rep||typeof s.rep!=="object") s.rep={}; if(!s.npc||typeof s.npc!=="object") s.npc={}; if(!s.flags||typeof s.flags!=="object") s.flags={}; TAC_FAC.factions.forEach(f=>{ if(typeof s.rep[f.id]!=="number") s.rep[f.id]=0; }); return s; }
function tacFacTier(v){ return v>=6?2:v>=2?1:v<=-6?-2:v<=-2?-1:0; }
function tacFaction(id){ return TAC_FAC.factions.find(f=>f.id===id)||null; }
function tacFacTierName(f,tier){ return f.tiers[tier+2]; }
function tacPerkText(tier){ return tier===1?"Sconto del 5% nei negozi della sede.":tier===2?"Sconto del 10% nei negozi della sede e riposo gratuito alla sede.":tier===-1?"Prezzi maggiorati del 5% alla sede.":tier===-2?"Prezzi maggiorati del 10% e la sede non ti ospita: niente riposo.":"Nessun vantaggio né svantaggio."; }
function tacSeatFaction(regionId){ return TAC_FAC.factions.find(f=>f.seat===regionId)||null; }
function tacPriceMul(tm,regionId){ const f=tacSeatFaction(regionId); if(!f) return 1; const t=tacFacTier(tacSoc(tm).rep[f.id]); return 1-0.05*t; }
function tacRestBarred(tm,regionId){ const f=tacSeatFaction(regionId); return !!(f&&tacFacTier(tacSoc(tm).rep[f.id])<=-2); }
function tacRestFree(tm,regionId){ const f=tacSeatFaction(regionId); return !!(f&&tacFacTier(tacSoc(tm).rep[f.id])>=2); }
function tacAddRep(tm,fid,n){ const s=tacSoc(tm); if(typeof s.rep[fid]!=="number") return; s.rep[fid]=Math.max(-12,Math.min(12,s.rep[fid]+n)); }
function tacNpcsAt(clk,regionId){ return TAC_NPCS.filter(n=>n.region===regionId&&n.phases.indexOf(clk.phaseName)>=0); }
function tacNpcBeat(tm,npc){ const st=tacSoc(tm).npc[npc.id]||{step:0,rel:0}, b=npc.story[st.step|0]; if(!b) return {done:true,beat:null}; const n=Object.keys(tm.cleared||{}).length; return n>=b.minCleared?{done:false,beat:b}:{done:false,wait:b.minCleared,beat:null}; }
function tacNpcGreet(tm,npc){ const s=tacSoc(tm), st=s.npc[npc.id]||{rel:0}; let t=0; if(npc.faction) t=tacFacTier(s.rep[npc.faction]); if(t<=-1||(st.rel|0)<=-1) return npc.greet[0]; if(t>=1||(st.rel|0)>=2) return npc.greet[2]; return npc.greet[1]; }
function tacSocApply(tm,npc,beat,ch){ const s=tacSoc(tm), st=s.npc[npc.id]||(s.npc[npc.id]={step:0,rel:0}); if((st.step|0)!==npc.story.indexOf(beat)) return null; st.step=(st.step|0)+1; const fx=ch.fx||{}; st.rel=Math.max(-3,Math.min(5,(st.rel|0)+(fx.rel|0))); Object.keys(fx.rep||{}).forEach(k=>tacAddRep(tm,k,fx.rep[k])); if(fx.flag) s.flags[fx.flag]=1; return fx; }
function tacRumorOk(tm,clk,r){ const w=r.when||{}, s=tacSoc(tm); if(w.always) return true; if(w.cleared) return !!(tm.cleared&&tm.cleared[w.cleared]); if(w.season) return clk.season===w.season; if(w.rep){ const t=tacFacTier(s.rep[w.rep.fazione]); return w.rep.min>0?t>=w.rep.min:t<=w.rep.min; } if(w.commissions) return Object.keys(tm.comm||{}).length>=w.commissions; if(w.flag) return !!s.flags[w.flag]; return false; }
function tacRumorsFor(tm,clk,regionId,n){ const ok=TAC_FAC.rumors.filter(r=>tacRumorOk(tm,clk,r)&&(!r.region||!r.region.length||r.region.indexOf(regionId)>=0)); const sp=ok.filter(r=>!(r.when&&r.when.always)), al=ok.filter(r=>r.when&&r.when.always); const key=r=>tacH32("r"+clk.day+regionId+r.id); sp.sort((a,b)=>key(a)-key(b)); al.sort((a,b)=>key(a)-key(b)); return sp.concat(al).slice(0,n); }

/* ---------- 1.9.0: economia, ecologia, boss erranti ---------- */
const TAC_ECO={"bosses": [{"id": "grigio", "name": "Il Grigio di Sette Inverni", "monster": "Dire Wolf", "escort": ["Dire Wolf", "Goblin"], "kinds": ["bosco", "passo", "villaggio"], "minDanger": 1, "minCleared": 1, "every": 9, "phase": 0, "dep": 1, "gold": 60, "rep": 2, "text": "Un lupo vecchio come la prima neve, con una cicatrice che gli taglia il muso. Il branco gli si stringe attorno e non abbaia mai.", "win": "Il Grigio cade senza un ringhio. Nella neve resta solo il silenzio, e i pastori potranno dormire.", "rumor": "Dicono che {boss} batta le terre di {luogo}: i pastori contano gli agnelli ogni sera."}, {"id": "tessiossa", "name": "Madre Tessiossa", "monster": "Giant Spider", "escort": ["Giant Spider", "Skeleton"], "kinds": ["bosco", "rovina", "palude"], "minDanger": 2, "minCleared": 2, "every": 11, "phase": 3, "dep": 1, "gold": 85, "rep": 2, "text": "Fili grigi tra gli alberi, e dentro ogni filo qualcosa che non si muove più. Madre Tessiossa non ha fretta.", "win": "La tela si sfilaccia nel vento. Dentro i bozzoli trovi ciò che la gente cercava da settimane.", "rumor": "Nei dintorni di {luogo} si trovano bozzoli appesi ai rami. Si parla di {boss}."}, {"id": "gorgoglio", "name": "Gorgoglio", "monster": "Troll", "escort": ["Orc", "Goblin"], "kinds": ["palude", "miniera", "passo"], "minDanger": 3, "minCleared": 3, "every": 12, "phase": 5, "dep": 2, "gold": 120, "rep": 3, "text": "Prima senti l'odore, poi il fango che ribolle. Gorgoglio si richiude le ferite da solo e si porta dietro quello che resta delle sue vittime.", "win": "Gorgoglio smette di rigenerarsi. La palude, per un momento, sembra respirare meglio.", "rumor": "A {luogo} sparisce il bestiame. I vecchi dicono che {boss} sia tornato."}, {"id": "cenere", "name": "Cenere Viva", "monster": "Ember Elemental", "escort": ["Ember Elemental", "Hellhound"], "kinds": ["miniera", "fortezza", "rovina"], "minDanger": 3, "minCleared": 4, "every": 10, "phase": 7, "dep": 2, "gold": 150, "rep": 3, "text": "Una colonna di brace che cammina sulle travi bruciate. Dove passa, la roccia resta lucida e calda per giorni.", "win": "La brace si spegne in un sospiro. Resta un cerchio di vetro nero, ancora tiepido.", "rumor": "I minatori di {luogo} giurano di aver visto {boss} camminare tra le travi."}, {"id": "ruggine", "name": "Ala di Ruggine", "monster": "Wyvern", "escort": ["Gnoll", "Orc"], "kinds": ["passo", "fortezza", "rovina"], "minDanger": 3, "minCleared": 6, "every": 13, "phase": 2, "dep": 3, "gold": 190, "rep": 4, "text": "Un'ombra lunga sul crinale, il rumore di ali che sembrano lamiere. Ala di Ruggine caccia dall'alto e non scende mai per primo.", "win": "L'ombra cade sulle rocce con un fragore di ferraglia. Il crinale è di nuovo libero.", "rumor": "I carovanieri evitano {luogo}: dicono che {boss} sorvoli il crinale all'alba."}, {"id": "sussurro", "name": "Il Sussurro dei Pozzi", "monster": "Wraith", "escort": ["Skeleton", "Wraith"], "kinds": ["rovina", "fortezza"], "minDanger": 4, "minCleared": 8, "every": 14, "phase": 9, "dep": 3, "gold": 240, "rep": 5, "text": "Ti chiama per nome da dietro un muro che non c'è. Il Sussurro ricorda ogni voce che ha spento, e le usa tutte.", "win": "Le voci tacciono una alla volta. L'ultima è la tua, e si spegne con le altre.", "rumor": "A {luogo} qualcuno sente il proprio nome dai pozzi. Si dice che sia {boss}."}], "habitat": {"inverno": {"Dire Wolf": 3, "Wraith": 1, "Skeleton": 1}, "primavera": {"Goblin": 2, "Giant Spider": 1, "Gnoll": 1}, "estate": {"Giant Spider": 2, "Ember Elemental": 2, "Dragon Whelp": 1}, "autunno": {"Gnoll": 2, "Orc": 2, "Skeleton": 1}}, "notes": {"inverno": "Con il freddo i branchi scendono verso le strade e i non morti si fanno più audaci.", "primavera": "Il disgelo risveglia ragni e predoni: le strade si riempiono di piccoli guai.", "estate": "Il caldo spinge il fuoco fuori dalle miniere e i ragni verso i boschi.", "autunno": "Dopo i raccolti, orchi e gnoll scendono a razziare le scorte."}, "kindMul": {"citta": 1.0, "villaggio": 0.95, "bosco": 1.0, "rovina": 1.05, "palude": 1.05, "fortezza": 1.1, "miniera": 1.1, "passo": 1.05}, "seasonMul": {"inverno": 1.06, "primavera": 1.0, "estate": 0.97, "autunno": 0.98}};
function tacEco(tm){ if(!tm.eco||typeof tm.eco!=="object") tm.eco={}; const e=tm.eco; ["dem","boss","trophy"].forEach(k=>{ if(!e[k]||typeof e[k]!=="object") e[k]={}; }); return e; }
function tacDemand(tm,regionId,day){ const d=tacEco(tm).dem[regionId]; if(!d) return 0; return Math.max(0,Math.min(0.2,(d.v||0)-Math.max(0,(day|0)-(d.day|0))*0.01)); }
function tacBuy(tm,regionId,day){ const e=tacEco(tm); e.dem[regionId]={v:Math.min(0.2,tacDemand(tm,regionId,day)+0.03),day:day|0}; }
function tacEcoMul(tm,region,clk){ const noise=((tacH32("p"+region.id+Math.floor(clk.day/7))%2001)-1000)/10000, m=(TAC_ECO.kindMul[region.kind]||1)*(TAC_ECO.seasonMul[clk.season]||1)*(1+noise)*(1+tacDemand(tm,region.id,clk.day)); return Math.max(0.85,Math.min(1.35,m)); }
function tacEcoLabel(m){ return m>=1.15?"molto cari":m>=1.05?"un po' cari":m<=0.92?"convenienti":m<=0.97?"un po' scontati":"nella media"; }
function tacBossAt(day){ return TAC_ECO.bosses.map(b=>{ const c=Math.floor((day+b.phase)/b.every), h=tacH32("bs"+b.id+c); if(h%3===0) return null; const regs=TAC_WORLD.regions.filter(r=>b.kinds.indexOf(r.kind)>=0&&r.danger>=b.minDanger); if(!regs.length) return null; return {b,cycle:c,region:regs[(h>>>4)%regs.length].id,key:b.id+":"+c}; }).filter(Boolean); }
function tacBossOpen(tm,x){ return Object.keys(tm.cleared||{}).length>=x.b.minCleared&&!tacEco(tm).boss[x.key]; }
function tacBossHere(tm,clk,regionId){ return tacBossAt(clk.day).filter(x=>x.region===regionId&&tacBossOpen(tm,x)); }
function tacBossEnc(x){ const b=x.b; return {id:"boss_"+b.id,title:b.name,text:b.text,type:"battaglia",pool:[b.monster].concat(b.escort),boss:b.monster,n:[3,4],elite:true,dep:b.dep,bossKey:x.key,win:b.win,kinds:[],minDanger:0}; }
function tacBossRumors(tm,clk,regionId){ return tacBossAt(clk.day).filter(x=>x.region!==regionId&&tacBossOpen(tm,x)).map(x=>{ const r=tacRegion(x.region); return x.b.rumor.replace("{boss}",x.b.name).replace("{luogo}",r?r.name:x.region); }); }
function tacBossReward(b,L){ return {gold:Math.round(b.gold*(1+(L|0)*0.06)),rep:b.rep}; }
function tacHabitatBonus(season,pool){ const h=TAC_ECO.habitat[season]||{}; let s=0; (pool||[]).forEach(n=>{ s+=h[n]||0; }); return Math.min(3,s); }

const TAC4X={TAC_ECO,tacEco,tacDemand,tacBuy,tacEcoMul,tacEcoLabel,tacBossAt,tacBossOpen,tacBossHere,tacBossEnc,tacBossRumors,tacBossReward,tacHabitatBonus,TAC_FAC,TAC_NPCS,tacSoc,tacFacTier,tacFaction,tacFacTierName,tacPerkText,tacSeatFaction,tacPriceMul,tacRestBarred,tacRestFree,tacAddRep,tacNpcsAt,tacNpcBeat,tacNpcGreet,tacSocApply,tacRumorOk,tacRumorsFor,TAC_TIME,TAC_FEST,TAC_PHASES,tacH32,tacClock,tacAdvance,tacWeatherAt,tacTravelCost,tacAtmos,tacFestivalToday,tacMarketDay,tacHerald,tacSeasonEvent,TAC_SCENES,TAC_COMM,tacScenesFor,tacCommissionsAt,TAC_CAMP,TAC_WORLD,tacChapterOf,tacRegion,tacWorldInit,tacRegionOpen,tacTravelOptions,tacRollEncounter,tacBasicSkill,TAC_LAWS,TAC_LAW_IDS,TAC_OBJS,TAC_RANKS,TAC_MISSIONS,TAC_BOSSES,TAC_GRADES,tacSpecCreature,tacMissionEnemies,tacBossOpts,tacBossEnemy,tacLevelFor,tacLawCheckAct,tacLawsFor,tacPenalize,tacDeployCells,tacDeployMove,tacDeployAuto,tacDeployEnd,tacFaceFoes,tacObjCells,tacObjProgress,tacObjText,tacRoundTick,tacCheckPhases,tacBossPhaseOf,tacGradeOf,tacBattleMuls,tacLawsRespected,tacMissionReward,tacRankOf,tacMissionUnlocked,tacXpNeed,TAC_CUT,tacCutter};

return {tacJobSubSkills,tacJobSubPassives,tacMoveBudget,tacMovePreview,tacMovePreviewText,tacRangeProfile,tacRangeText,tacComboInfo,TAC_PV,TAC_SLOT_LV,tacGrantAll,tacSlotMax,tacSlotNextLv,TAC_AP_TIER,TAC_RARITY_NAME,TAC_JOB_RATE,TAC_STONE_AP,tacApNeed,tacBattlePa,tacDiffMul,tacWeaponKind,tacTeachesOf,tacEquippedItems,tacWkOf,tacLearning,tacGainAp,tacApplyStone,tacMasteredJobs,tacMasteryMul,tacGearStats,TAC_ITEMS,tacItemTemplate,tacItemPrice,tacShopStock,tacDropItem,tacUpgradePv,tacHashStr,TAC_POOL,tacSkillText,tacRng,tacP,tacC,TAC_JOBS,TAC_SKILLS,TAC_REACTIONS,TAC_PASSIVES,TAC_SKILL_BY_ID,TAC_MAPS,TAC_TERRAINS,TAC_STATUS,TAC_FAMILY_AFFINITY,TAC_FACING,TAC_DIRS,TAC_MONSTER_TABLE,TAC_ROLES,TAC_CLASS_TO_JOB,TAC_ELEMENTS,tacDerive,tacFacingClass,tacHeightBonus,tacHitChance,tacDamage,tacRoll,tacNextActor,tacForecast,tacForecastDetail,tacParseMap,tacReach,tacEnemyOpts,tacEnemyLevel,tacHeroOpts,tacGregarioOpts,tacMapOf,tacCell,tacKey,tacMakeUnit,tacCreateBattle,tacUnit,tacAlive,tacAt,tacMoveArea,tacPathTo,tacDirTo,tacLos,tacAttackInfo,tacTargetsFrom,tacCalc,tacBeginTurn,tacPatchBattle,tacStartActivation,tacRefreshSpd,tacAddStatus,tacRemoveStatus,tacEndActivation,tacKill,tacDispatch,tacAiPlan,tacRunAiTurn,tacStart,tacSimulate,tacMapCheck,TAC_VERSION,
 TAC_MON_SKILLS,TAC_MON_SKILL_BY_ID,TAC_MON_SKILLS_OF,TAC_PROFILES,TAC_REA_BY_ID,TAC_PAS_BY_ID,tacJobUnlocked,TAC_JOBLV_UNLOCK,TAC_JOBLV_REA,TAC_JOBLV_PAS,TAC_LEVEL_UNLOCK,tacAbility,tacAbilityKind,tacJobSkills,tacUnlockedBy,tacMigrateChar,tacGrantJobUnlocks,tacGainJobXp,tacSetJob,tacSetSlot,tacCleanSlots,tacAutoSlots,tacGenRecruit,tacMemberOpts,tacMemberLevelUp,tacMemberXpForLevel,TAC_RECRUIT_COSTS,TAC_COMPANY_MAX,TAC_SLOT_MAX,tacEff,tacTer,tacRangeCells,tacAreaCells,tacCellInRange,tacSkillCheck,tacPreviewSkill,tacCalcSkill,tacSkillUsable,tacBasicSkill,tacSkillCost,tacJobXpToReach,tacJobLevelOf,tacStatusChance,tacCrystalAt,tacAiActs,tacIsHostile,tacLoadoutOf,TAC_STATUS_BOSS,tacAddStatus,tacKill,tacSelfDamage,tacEndActivation,tacHash,tacCanMove,tacSilenced,tacIsHostileStatus,tacCellFree,tacLandingFor,tacRefreshSpd,TAC_PT_MAX,tacActCheck,tacHasPas,tacTerrOf,TAC_MAPS,TAC_MAP_ORDER,tacMapCheck,tacPatchBattle,tacCheckEnd,tacDispatch,tacDispatch0,tacMapOf,...TAC4X};
})();
if(typeof module!=="undefined") module.exports=MRTAC_CORE;
/*TAC_CORE_END*/

/* =====================  SPRITE procedurali 24x28 (pixel art da codice)  ===================== */
var MRTAC_SPR=(function(){
"use strict";
const SW=24, SH=28, cache={}, flashC=new WeakMap();
const C=(g,x,y,w,h,c)=>{g.fillStyle=c;g.fillRect(x,y,w,h);};
function adj(r,g,b,d){return [Math.max(0,Math.min(255,r+d)),Math.max(0,Math.min(255,g+d)),Math.max(0,Math.min(255,b+d))];}
/* pittura: 4 bande di luce (alto-sinistra), ombre che virano al viola, luci ambra, dithering Bayer, outline colorato (selout) e luce di bordo */
const BAY=[0,2,3,1];
function mixc(c,t,k){ return [c[0]+(t[0]-c[0])*k,c[1]+(t[1]-c[1])*k,c[2]+(t[2]-c[2])*k]; }
function paint(g, outline, gold){
  const im=g.getImageData(0,0,SW,SH), d=im.data, s=new Uint8ClampedArray(d), ix=(x,y)=>(y*SW+x)*4;
  const A=(x,y)=>(x<0||y<0||x>=SW||y>=SH)?0:s[ix(x,y)+3];
  const SHD=[53,28,45], WARM=[255,208,154];
  for(let y=0;y<SH;y++) for(let x=0;x<SW;x++){
    const i=ix(x,y);
    if(s[i+3]===0){
      let n=null; if(A(x-1,y)>0) n=ix(x-1,y); else if(A(x,y-1)>0) n=ix(x,y-1); else if(A(x+1,y)>0) n=ix(x+1,y); else if(A(x,y+1)>0) n=ix(x,y+1);
      if(n!==null){ let c=outline||mixc([s[n],s[n+1],s[n+2]],[34,16,26],0.78); if(!outline&&(x<SW&&A(x+1,y)>0||A(x,y+1)>0)) c=mixc(c,[147,96,78],0.0); d[i]=c[0];d[i+1]=c[1];d[i+2]=c[2];d[i+3]=255; }
      continue;
    }
    let k=((SH*0.5-y)/SH)*0.34+((SW*0.5-x)/SW)*0.26;
    k+=(BAY[(y&1)*2+(x&1)]-1.5)*0.05;
    const tl=(A(x-1,y)===0||A(x,y-1)===0), br=(A(x+1,y)===0||A(x,y+1)===0);
    if(tl) k+=0.16; if(br) k-=0.2;
    let c=[s[i],s[i+1],s[i+2]];
    if(k<-0.14) c=mixc(c.map(v=>v*0.62),SHD,0.34);
    else if(k<0.0) c=mixc(c.map(v=>v*0.84),SHD,0.14);
    else if(k>0.22) c=mixc(c,WARM,0.40);
    else if(k>0.1) c=mixc(c,WARM,0.17);
    if(y>0&&A(x+1,y-1)===0&&A(x,y-1)===0&&k>0.0) c=mixc(c,[245,184,121],0.35);
    d[i]=c[0];d[i+1]=c[1];d[i+2]=c[2];
  }
  g.putImageData(im,0,0);
}
const PAL0={skin:"#bd8063",hair:"#38232a",cloth1:"#762f3d",cloth2:"#40232e",metal:"#a77b51",accent:"#ed974b",eye:"#ffd27a"};
function humanoid(g,view,f,pal,o){
  const p=Object.assign({},PAL0,pal), back=view==="back";
  o=Object.assign({tall:0,bulk:0,weapon:"sword",shield:false,hood:false,cape:false,robe:false,helm:false,horns:false,skull:false,extra:""},o);
  const H=Math.max(-2,Math.min(3,o.tall|0)), B=Math.max(0,Math.min(4,o.bulk|0)), cx=12;
  let legA=f===1?-2:f===2?2:f===4?-2:0, legB=-legA, armA=-legA, armB=legA, spread=f===3?1:0;
  if(f===3){ armB=-5; armA=1; } else if(f===4){ armB=3; armA=-2; } else if(f===5){ armA=2; armB=2; legA=1; legB=1; } else if(f===6){ armA=-5; armB=-5; }
  const skin=p.skin,c1=p.cloth1,c2=p.cloth2,metal=p.metal,accent=p.accent;
  const left=cx-3-(B>>1)-spread, right=cx+1+spread;
  if(o.cape||back){ C(g,cx-5,9+H,10+B,12,c2); C(g,cx-6,12+H,2,8,c1); C(g,cx+5+B,12+H,2,8,c1); if(f) C(g,cx-5,21+H,10+B,2,c1); }
  if(o.extra==="quiver"&&!back){ C(g,cx-6,8+H,2,9,"#4a321e"); C(g,cx-6,6+H,1,3,"#e8e0cc"); C(g,cx-5,7+H,1,2,"#c58c50"); }
  const legY=19+H;
  C(g,left,legY+Math.max(0,legA),4,6,c2); C(g,left+legA,legY+5+Math.max(0,legA),5,2,"#2a1a14"); C(g,left+legA,legY+5+Math.max(0,legA),5,1,metal);
  C(g,right,legY+Math.max(0,legB),4,6,c2); C(g,right+legB,legY+5+Math.max(0,legB),5,2,"#2a1a14"); C(g,right+legB,legY+5+Math.max(0,legB),5,1,metal);
  const tw=8+B; C(g,cx-(tw>>1),10+H,tw,10,c1); C(g,cx-3,11+H,6,6,c2); C(g,cx-1,11+H,2,7,accent);
  C(g,cx-(tw>>1),17+H,tw,2,"#2a1a14"); C(g,cx-1,17+H,2,2,accent);   /* cintura e fibbia */
  if(o.robe){ C(g,cx-6-(B>>1),14+H,12+B,7,c1); C(g,cx-7-(B>>1),20+H,14+B,2,c2); C(g,cx-1,14+H,2,7,accent); }
  if(o.extra==="ribs"&&!back){ for(let i=0;i<3;i++){ C(g,cx-3,11+H+i*2,6,1,"#e6dcc0"); } }
  if(o.extra==="sun"&&!back){ C(g,cx-1,11+H,2,5,"#ffe08a"); C(g,cx-2,12+H,4,1,"#ffe08a"); }
  if(o.extra==="fur"){ C(g,cx-6-(B>>1),9+H,12+B,3,p.hair); C(g,cx-6-(B>>1),12+H,2,1,p.hair); C(g,cx+4+(B>>1),12+H,2,1,p.hair); }
  C(g,cx-6-(B>>1),11+H+armA,3,7,c1); C(g,cx+4,11+H+armB,3,7,c1);
  C(g,cx-6-(B>>1),16+H+armA,3,2,skin); C(g,cx+4,16+H+armB,3,2,skin);
  C(g,cx-7-(B>>1),10+H,4,3,metal); C(g,cx+4,10+H,4,3,metal);
  const hy=3+H;
  C(g,cx-4,hy,8,7,skin); C(g,cx-5,hy+2,2,3,skin); C(g,cx+3,hy+2,2,3,skin);
  if(o.extra==="ears"){ C(g,cx-7,hy+1,3,2,skin); C(g,cx+4,hy+1,3,2,skin); }
  if(o.hood){ C(g,cx-5,hy-1,10,5,c2); C(g,cx-4,hy+3,8,2,c1); if(back) C(g,cx-5,hy+1,10,7,c2); }
  else if(o.helm){ C(g,cx-5,hy-1,10,4,metal); C(g,cx-5,hy+2,10,2,c2); C(g,cx-2,hy-3,4,2,accent); if(o.extra==="plume"){ C(g,cx-1,hy-3,3,3,"#c23b2a"); C(g,cx,hy-3,1,2,"#ff5a3c"); } }
  else if(o.skull){ if(o.extra==="crown"){ C(g,cx-4,hy-2,8,2,"#b98a52"); C(g,cx-3,hy-3,1,1,"#e0a83c"); C(g,cx,hy-3,1,1,"#e0a83c"); C(g,cx+3,hy-3,1,1,"#e0a83c"); } }
  else { C(g,cx-5,hy-1,10,3,p.hair); C(g,cx-5,hy+1,2,4,p.hair); }
  if(o.horns){ C(g,cx-5,hy-4,2,4,metal); C(g,cx+3,hy-4,2,4,metal); }
  if(!back){ const ey=f===5?"#1c1214":p.eye; C(g,cx-3,hy+3,2,1,ey); C(g,cx+1,hy+3,2,1,ey); C(g,cx-1,hy+5,2,1,o.skull?"#1c1214":(f===5||f===4)?"#4a1a18":c2); if(o.skull){C(g,cx-3,hy+2,2,2,"#1c1214");C(g,cx+1,hy+2,2,2,"#1c1214");C(g,cx-3,hy+3,1,1,p.eye);C(g,cx+1,hy+3,1,1,p.eye);}
    if(o.extra==="mask"){ C(g,cx-4,hy+4,8,3,c2); } if(o.extra==="tusks"){ C(g,cx-3,hy+5,1,2,"#f6efe0"); C(g,cx+2,hy+5,1,2,"#f6efe0"); } if(o.extra==="paint"){ C(g,cx-4,hy+2,8,1,"#8a0f0f"); } }
  else if(!o.hood) C(g,cx-4,hy+2,8,2,o.skull?skin:p.hair);
  const wx=back?2:17, wy=Math.max(o.weapon==="staff"?8:3,10+H+(f===3?-6:f===4?3:f===6?-3:0)), wxx=wx+(f===4&&!back?1:0);
  if(o.weapon==="sword"){ C(g,wxx,wy+1,2,8,"#cfc6b4"); C(g,wxx,wy,1,2,"#e8e0cc"); C(g,wxx-1,wy+7,4,2,accent); C(g,wxx,wy+9,2,3,c2); if(f===4){ C(g,wxx+2,wy+2,1,6,"#fff3d0"); } }
  else if(o.weapon==="dagger"){ C(g,wxx,wy+5,2,5,"#cfc6b4"); C(g,wxx-1,wy+9,4,1,accent); C(g,wxx,wy+10,2,2,c2); }
  else if(o.weapon==="bow"){ C(g,wxx,wy,1,11,accent); C(g,wxx+1,wy-1,1,2,accent); C(g,wxx+1,wy+10,1,2,accent); C(g,wxx+2,wy+1,1,9,f===3?"#e8e0cc":"#a89c80"); }
  else if(o.weapon==="staff"){ C(g,wxx,wy-4,2,17,c2); C(g,wxx-1,wy-6,4,3,accent); C(g,wxx,wy-7,2,2,f===6?"#ffffff":p.eye); if(f===6){ C(g,wxx-2,wy-8,6,1,"#ffe9b0"); C(g,wxx+1,wy-9,0,0,"#fff"); } }
  else if(o.weapon==="axe"){ C(g,wxx,wy+2,2,11,c2); C(g,wxx-3,wy,5,5,"#b9b2a2"); C(g,wxx-3,wy,2,2,"#e8e0cc"); }
  else if(o.weapon==="club"){ C(g,wxx,wy+3,3,9,c2); C(g,wxx-1,wy,5,5,metal); }
  if(o.shield){ C(g,back?18:2,12+H,4,7,metal); C(g,back?19:3,13+H,2,5,c1); C(g,back?19:3,14+H,2,1,accent); }
  if(f===6&&!back){ C(g,cx-8,hy+10+armA,2,2,"#fff0b8"); C(g,cx+6,hy+10+armB,2,2,"#fff0b8"); }
}
function quad(g,p,view,f,o){
  const c=Object.assign({},PAL0,p), back=view==="back", fo=f===1?1:f===2?-1:0;
  const R=(a,b,w,h,col)=>C(g,a,b,w,h,col);
  R(5,12,14,7,c.cloth2); R(7,10,11,8,c.cloth1); R(9,15,8,3,c.skin);
  R(6+fo,17,3,6,c.cloth2); R(15-fo,17,3,6,c.cloth2); R(9-fo,17,3,6,c.cloth2); R(18+fo,17,3,6,c.cloth2);
  R(5+fo,22,4,2,c.metal); R(14-fo,22,4,2,c.metal); R(8-fo,22,4,2,c.metal); R(17+fo,22,4,2,c.metal);
  R(back?3:16,8,6,6,c.cloth2); R(back?2:16,5,7,6,c.skin); R(back?3:17,4,5,2,c.cloth1);
  if(!back){ R(18,7,1,1,c.eye); R(20,7,1,1,c.eye); R(21,9,1,2,"#f0e8d8"); }
  R(back?16:1,14,5,2,c.cloth2); R(back?19:0,13,3,2,c.cloth1);
  if(o&&o.hell){ R(8,9,2,2,c.accent); R(12,8,2,2,c.accent); R(16,10,2,2,c.accent); R(20,3,2,3,c.accent); }
  if(o&&o.dragon){ R(5,8,5,5,c.cloth2);R(3,6,4,4,c.cloth1);R(2,5,2,3,c.accent);R(14,8,5,5,c.cloth2);R(18,6,4,4,c.cloth1);R(21,5,2,3,c.accent);R(16,3,2,3,c.metal);R(21,3,2,3,c.metal);R(9,12,2,2,c.accent);R(13,13,2,2,c.accent); }
  if(o&&o.basil){ R(14,4,7,3,c.cloth1);R(17,3,3,2,c.accent);R(8,10,3,2,c.metal);R(6,11,2,2,c.accent); }
}
function spider(g,p,view,f){ const c=Object.assign({},PAL0,p), fo=f===1?2:f===2?-2:0, R=(a,b,w,h,col)=>C(g,a,b,w,h,col);
  R(4,9,5,1,c.cloth2);R(3,10+fo,2,7,c.cloth2);R(7,15+fo,5,1,c.cloth2);R(15,9,5,1,c.cloth2);R(19,10-fo,2,7,c.cloth2);R(12,15-fo,5,1,c.cloth2);
  R(2,12,3,1,c.cloth2);R(19,13,3,1,c.cloth2);R(6,18,3,1,c.cloth2);R(15,18,3,1,c.cloth2);
  R(8,11,9,8,c.cloth2);R(9,10,7,2,c.cloth1);R(10,17,5,2,c.metal);R(10,6,6,6,c.cloth1);R(11,5,4,2,c.cloth2);
  if(view!=="back"){R(11,8,1,2,c.eye);R(14,8,1,2,c.eye);R(12,10,2,2,"#f0e8d8");} else { R(10,13,5,3,c.accent); } }
function wraith(g,p,view,f){ const c=Object.assign({},PAL0,p), fo=f===1?1:f===2?-1:0, R=(a,b,w,h,col)=>C(g,a,b,w,h,col);
  R(7,2,10,3,c.cloth2);R(5,4,14,6,c.cloth1);R(7,8,10,7,c.cloth2);
  if(view!=="back"){R(9,7,6,5,"#160f1c");R(10,9,2,1,c.eye);R(14,9,2,1,c.eye);}
  R(4,10,4,5,c.cloth1);R(16,10,4,5,c.cloth1);R(7,15,3,3,c.cloth1);R(10,16+fo,3,4,c.cloth2);R(13,15-fo,3,3,c.cloth1);R(16,16,2,2,c.cloth2);R(8,18,2,3,c.cloth2);R(15,18,2,2,c.cloth1); }
function golem(g,p,view,f){ const c=Object.assign({},PAL0,p), fo=f===1?1:f===2?-1:0, R=(a,b,w,h,col)=>C(g,a,b,w,h,col);
  R(6,3,12,5,c.metal);R(4,8,16,11,c.cloth2);R(5,9,14,9,c.metal);R(2,9+fo,5,8,c.cloth2);R(17,9-fo,5,8,c.cloth2);R(1,16+fo,6,3,c.metal);R(17,16-fo,6,3,c.metal);R(7,19,4,6,c.cloth2);R(14,19,4,6,c.cloth2);R(6,24,6,2,c.metal);R(13,24,6,2,c.metal);
  if(view!=="back"){R(8,5,2,2,c.accent);R(14,5,2,2,c.accent);R(10,11,2,3,c.accent);R(13,15,2,2,c.accent);} else {R(9,11,6,2,c.cloth2);} }
function ember(g,p,view,f){ const c=Object.assign({},PAL0,p), fo=f===1?1:f===2?-1:0, R=(a,b,w,h,col)=>C(g,a,b,w,h,col);
  R(8,19,8,5,c.cloth2);R(6,14,12,7,c.cloth1);R(8,8,9,9,c.accent);R(10,4,6,7,"#ffbd55");R(7,7,3,7,c.accent);R(15,6,4,8,c.accent);R(10,2+fo,3,4,"#ffe09a");R(5,18,3,3,c.accent);R(16,17,4,3,c.accent);R(14,1-fo,2,3,"#ffbd55");
  if(view!=="back"){R(9,11,2,2,c.eye);R(14,11,2,2,c.eye);} }
function mimic(g,p,view,f){ const c=Object.assign({},PAL0,p), R=(a,b,w,h,col)=>C(g,a,b,w,h,col), fo=f===1?1:0;
  R(4,12,16,10,c.cloth2);R(3,10,18,4,c.metal);R(5,13,14,7,c.cloth1);R(10,14,4,5,c.accent);
  R(5,6-fo,14,5,c.cloth2);R(6,7-fo,12,2,c.cloth1);
  if(view!=="back"){ for(let i=0;i<6;i++){R(7+i*2,9,1,2,"#f4ecd8");R(8+i*2,7-fo,1,2,"#f4ecd8");} R(8,5-fo,2,2,c.eye);R(14,5-fo,2,2,c.eye); R(11,11,2,3,"#c0392b"); }
  R(5,22,4,2,c.cloth2);R(15,22,4,2,c.cloth2); }
/* palette e opzioni per creatura */
const SK={skin:"#c89070"};
const RACE_SKIN={Human:"#c89070",Elf:"#dcb896",Dwarf:"#b87a5a",Halfling:"#d0a07a",Gnome:"#e0b896",Orc:"#7a9a58",Tiefling:"#a86088",Dragonborn:"#5a9a78",HalfElf:"#d0a888","Half-Elf":"#d0a888","Half-Orc":"#8a9a60"};
function heroLook(u){
  const k=u.klass||"Fighter", skin=RACE_SKIN[u.race]||"#c89070", greg=u.gregario;
  const hairs=["#38232a","#6a3b1e","#c9a35a","#2a2a30","#8a3a22"]; let h=0; for(const ch of u.name) h=(h*31+ch.charCodeAt(0))|0; const hair=hairs[Math.abs(h)%hairs.length];
  const blue=greg?{cloth1:"#3b4f7a",cloth2:"#232c44"}:{};
  const M={
   Fighter:[Object.assign({skin,hair,cloth1:"#762f3d",cloth2:"#40232e",metal:"#b68b57",accent:"#e5a05c"},blue),{weapon:"sword",shield:true,helm:true,bulk:1,extra:"plume"}],
   Barbarian:[{skin,hair:"#6a3b1e",cloth1:"#7a4a2a",cloth2:"#3a261a",metal:"#a27a4d",accent:"#d39a55"},{weapon:"axe",bulk:3,tall:1,extra:"fur"}],
   Wizard:[{skin,hair,cloth1:"#51334e",cloth2:"#241e32",metal:"#ad8457",accent:"#d18b53",eye:"#f4c778"},{weapon:"staff",robe:true,hood:true,tall:1}],
   Rogue:[{skin,hair,cloth1:"#3a3a48",cloth2:"#1e1e28",metal:"#8a8a98",accent:"#c58c50"},{weapon:"dagger",hood:true,cape:true,extra:"mask"}],
   Cleric:[{skin,hair,cloth1:"#c9bfa6",cloth2:"#6a5a3a",metal:"#d3a85a",accent:"#e8c46a"},{weapon:"club",shield:true,robe:true,bulk:1,extra:"sun"}],
   Ranger:[Object.assign({skin,hair,cloth1:"#46503a",cloth2:"#252e28",metal:"#94704c",accent:"#c58c50",eye:"#d9bd79"},greg?{cloth1:"#4e6a3a"}:{}),{weapon:"bow",hood:true,cape:true,extra:"quiver"}]
  }[k]||[{},{}];
  return M;
}
const ENEMY={
  goblin:["h",{skin:"#8eaa59",hair:"#342b22",cloth1:"#60402d",cloth2:"#30251f",metal:"#98764a",accent:"#cf9950",eye:"#f6c44c"},{weapon:"dagger",tall:-2,extra:"ears"}],
  skeleton:["h",{skin:"#d9ccac",hair:"#b9aa89",cloth1:"#55404a",cloth2:"#30262d",metal:"#aa895e",accent:"#d6a25d",eye:"#ff9a4c"},{weapon:"sword",skull:true,extra:"ribs"}],
  gnoll:["h",{skin:"#ad8756",hair:"#47352b",cloth1:"#755038",cloth2:"#35272a",metal:"#a27a4d",accent:"#d39a55",eye:"#ffbb55"},{weapon:"axe",bulk:2,tall:1,extra:"fur"}],
  orc:["h",{skin:"#64834b",hair:"#29231d",cloth1:"#59333a",cloth2:"#29232a",metal:"#aa7950",accent:"#d78b4e",eye:"#ffcf66"},{weapon:"axe",bulk:4,tall:1,horns:true,extra:"tusks"}],
  troll:["h",{skin:"#65816c",hair:"#353a30",cloth1:"#485746",cloth2:"#29352e",metal:"#89734e",accent:"#d18c4f",eye:"#f4c56a"},{weapon:"club",bulk:4,tall:2}],
  lich:["h",{skin:"#c9c2a8",hair:"#222",cloth1:"#3a2a5a",cloth2:"#1e1630",metal:"#a58ad0",accent:"#9b6bff",eye:"#7dffd2"},{weapon:"staff",robe:true,hood:true,tall:1,skull:true,cape:true,extra:"crown"}],
  beast:["q",{skin:"#a08060",cloth1:"#6a5236",cloth2:"#3b2d1e",metal:"#cdbfa0",accent:"#c58c50",eye:"#ffd27a"},{}],
  demon:["q",{skin:"#7a2a22",cloth1:"#5a1a16",cloth2:"#2a0e0c",metal:"#c9a35a",accent:"#ff6a2c",eye:"#ffd24c"},{hell:true}],
  basilisk:["q",{skin:"#6a8a52",cloth1:"#3f5a3a",cloth2:"#243a26",metal:"#b9a050",accent:"#d9c04a",eye:"#ff5a3c"},{basil:true}],
  dragon:["q",{skin:"#8a2a2a",cloth1:"#6a1a1a",cloth2:"#3a0e10",metal:"#e0c880",accent:"#ff7a2a",eye:"#ffe27a"},{dragon:true}],
  spider:["s",{cloth1:"#3a2a40",cloth2:"#1e1426",metal:"#6a5a70",accent:"#b03a5a",eye:"#ff4a5a"},{}],
  wraith:["w",{cloth1:"#3b3652",cloth2:"#1e1a2e",accent:"#8a7ad0",eye:"#9dfcff"},{}],
  golem:["g",{metal:"#7a7468",cloth2:"#3e3a34",accent:"#ff9a3c"},{}],
  elemental:["e",{cloth1:"#7a1a12",cloth2:"#3a0c08",accent:"#ff6a2c",eye:"#fff2a8"},{}],
  mimic:["m",{cloth1:"#6a4326",cloth2:"#35200f",metal:"#c9a35a",accent:"#e8c46a",eye:"#ff5a3c"},{}]
};
(function(){ const A=ENEMY; A.hound=A.demon; A.zombie=A.skeleton; A.ghoul=A.skeleton; A.bandit=A.goblin; A.cultist=A.goblin; A.ogre=A.troll; A.vampire=A.lich; A.wyvern=A.dragon; A.hydra=A.dragon; A.sentinel=["e",{cloth1:"#3a3258",cloth2:"#171229",accent:"#a58af0",eye:"#e9dcff"},{}]; })();
function keyOf(u){ if(u.sprite==="hero") return "hero|"+(u.klass||"")+"|"+(u.race||"")+"|"+(u.gregario?"g":"m")+"|"+u.name; const b=u.ref&&u.ref.baseName; if(b==="Mimic") return "mimic"; return u.sprite||"goblin"; }
function build(u,view,f){
  const cv=document.createElement("canvas"); cv.width=SW; cv.height=SH; const g=cv.getContext("2d",{willReadFrequently:true});
  let outline=null, isH=false;
  if(u.sprite==="hero"){ const L=heroLook(u); humanoid(g,view,f,L[0],L[1]); isH=true; }
  else { const key=keyOf(u), E=ENEMY[key]||ENEMY.goblin; let pal=E[1];
    if(u.elite) pal=Object.assign({},pal,{accent:"#ffd24c",metal:"#e8c46a"});
    if(E[0]==="h"){ humanoid(g,view,f,pal,Object.assign({},E[2],u.boss?{bulk:Math.min(4,(E[2].bulk||0)+2),tall:Math.min(3,(E[2].tall||0)+1),horns:true}:{})); isH=true; }
    else { /* pose delle creature non umanoidi: spostamenti del corpo intero */
      const ps=f>=3?[0,0,0,[-1,1],[3,0],[-2,0],[0,-1]][f]:0, ff=f>=3?0:f; g.save(); if(ps) g.translate(ps[0]*(view==="back"?-1:1),ps[1]);
      if(E[0]==="q") quad(g,pal,view,ff,E[2]); else if(E[0]==="s") spider(g,pal,view,ff); else if(E[0]==="w") wraith(g,pal,view,ff);
      else if(E[0]==="g") golem(g,pal,view,ff); else if(E[0]==="e") ember(g,pal,view,ff); else mimic(g,pal,view,ff);
      g.restore(); }
    if(u.elite||u.boss) outline=[120,84,20]; }
  paint(g,outline); return cv;
}
function get(u,facing,pose){
  const view=(facing===0||facing===3)?"back":"front", k=keyOf(u)+(u.elite?"E":"")+(u.boss?"B":"")+"|"+view+"|"+(pose|0);
  return cache[k]||(cache[k]=build(u,view,pose|0));
}
function flash(cv){ let f=flashC.get(cv); if(f) return f; f=document.createElement("canvas"); f.width=cv.width; f.height=cv.height; const g=f.getContext("2d"); g.drawImage(cv,0,0); g.globalCompositeOperation="source-atop"; g.fillStyle="#fff"; g.fillRect(0,0,f.width,f.height); flashC.set(cv,f); return f; }
function portrait(u,px){ { const A=window.MRTAC_ART, s=A&&A.slugOf?A.slugOf(u):null, im=s&&A.get(s+"_idle"); if(im){ const k=A.k[s]||1, sz=100*k, cx=108, cy=(255-210*k)+0.22*210*k, c2=document.createElement("canvas"); c2.width=c2.height=px*3; const x2=c2.getContext("2d"); x2.imageSmoothingEnabled=true; x2.imageSmoothingQuality="high"; x2.fillStyle=(u.team==="e"||u.ally===false)?"#2a1210":"#121a2a"; x2.fillRect(0,0,c2.width,c2.height); x2.drawImage(im,cx-sz/2,cy-sz*0.5,sz,sz,0,0,c2.width,c2.height); return c2; } }
  const cv=document.createElement("canvas"); cv.width=px; cv.height=px; const g=cv.getContext("2d"); g.imageSmoothingEnabled=false; const s=get(u,1,0); const sc=Math.max(1,Math.floor(px/20)); g.drawImage(s,4,2,16,14,0,0,px,px); return cv; }
return {get,flash,portrait,SW,SH};
})();


/* =====================  ARTE DIPINTA (asset esterni WebP, ripiego procedurale)  ===================== */
var MRTAC_ART=(function(){
"use strict";
const BASES=["https://raw.githubusercontent.com/CarmineAbbagnale/rollone-desktop/main/assets/tactics/","https://cdn.jsdelivr.net/gh/CarmineAbbagnale/rollone-desktop@main/assets/tactics/"];
const SUBJ=["guerriero","mago","ladro","chierico","ranger","barbaro","goblin","scheletro","orco","negromante"], POSE=["idle","back","atk","ko"];
const NAMES=["tac_top_a","tac_top_b","tac_top_w","tac_wall_l","tac_wall_r","tac_bg_cripta"]; SUBJ.concat(["lupo","ragno","zombi","ghoul","ogre","bandito","cultista","demone","drago","golem","spettro","mimic","vampiro","viverna","idra"]).forEach(s=>POSE.forEach(p=>NAMES.push(s+"_"+p)));
["spuntoni","ruota","glifo","fossa","piastra","fiamma","rete","ossa","barile","cassa","torcia","cristallo","funghi","acqua","lava","tossico","scrigno","altare","leva","forziere","forziere_aperto","enigma","sequenza","portale"].forEach(n=>NAMES.push("prop_"+n));
["grulk","vhal","molvath","kaelthas","colosso","nihil"].forEach(n=>NAMES.push("boss_"+n+"_idle"));
const BOSSK={"Grulk":"boss_grulk","Vhal":"boss_vhal","Molvath":"boss_molvath","Kaelthas":"boss_kaelthas","Colossus":"boss_colosso","Nihil":"boss_nihil"};
const BOSSS={orc:"boss_grulk",gnoll:"boss_grulk",lich:"boss_vhal",demon:"boss_molvath",dragon:"boss_kaelthas",golem:"boss_colosso",wraith:"boss_nihil"};
const CN="mr-tac-art-v1", img={}, cbs=[]; let started=false;
const A={ok:false, loaded:0, total:NAMES.length};
async function blobOf(name){
  let cache=null; try{ if(window.caches) cache=await caches.open(CN); }catch(e){}
  for(const b of BASES){ const url=b+name+".webp";
    try{ if(cache){ const m=await cache.match(url); if(m) return await m.blob(); }
      const r=await fetch(url,{mode:"cors"}); if(r&&r.ok){ if(cache){ try{ await cache.put(url,r.clone()); }catch(e){} } return await r.blob(); } }catch(e){} }
  return null; }
async function one(n){ try{ const bl=await blobOf(n); if(!bl) return; img[n]=await createImageBitmap(bl); A.loaded++; }catch(e){} }
const PKK={guerriero:1,mago:1,ladro:.95,chierico:1,ranger:1,barbaro:1.08,goblin:.72,scheletro:.98,orco:1.2,negromante:1,lupo:.7,ragno:.7,zombi:1,ghoul:.95,ogre:1,bandito:.98,cultista:1,demone:1.1,drago:.8,golem:1.1,spettro:1.1,mimic:.8,vampiro:1.05,viverna:.72,idra:.8};
const DKK={ogre:1.35,demone:1.3,drago:1.8,golem:1.5,viverna:1.5,idra:1.7};
const HKK={Fighter:"guerriero",Paladin:"guerriero",Barbarian:"barbaro",Wizard:"mago",Sorcerer:"mago",Warlock:"mago",Rogue:"ladro",Bard:"ladro",Cleric:"chierico",Druid:"chierico",Monk:"chierico",Ranger:"ranger"};
const EKK={goblin:"goblin",skeleton:"scheletro",orc:"orco",gnoll:"orco",lich:"negromante",beast:"lupo",hound:"lupo",spider:"ragno",demon:"demone",dragon:"drago",golem:"golem",wraith:"spettro",troll:"ogre",basilisk:"viverna",zombie:"zombi",ghoul:"ghoul",bandit:"bandito",cultist:"cultista",ogre:"ogre",vampire:"vampiro",wyvern:"viverna",hydra:"idra"};
Object.keys(BOSSK).forEach(k=>{ DKK[BOSSK[k]]=1.15; });
A.k=PKK; A.d=function(s){ return DKK[s]||PKK[s]||1; };
A.slugOf=function(u){ if(!A.ok) return null; let s=null; if(u.sprite==="hero") s=HKK[u.klass||"Fighter"]||"guerriero"; else if(u.ref&&u.ref.baseName==="Mimic") s="mimic"; else s=EKK[u.sprite]||null; if(u.boss&&BOSSS[u.sprite]&&img[BOSSS[u.sprite]+"_idle"]) s=BOSSS[u.sprite]; if(u.boss&&u.name){ for(const k in BOSSK){ if(u.name.indexOf(k)>=0&&img[BOSSK[k]+"_idle"]){ s=BOSSK[k]; break; } } } return (s&&img[s+"_idle"])?s:null; };
A.get=function(n){ return img[n]||null; };
A.load=function(){ if(started||typeof createImageBitmap!=="function"||typeof fetch!=="function") return; started=true;
  const first=NAMES.slice(0,6), rest=NAMES.slice(6);
  Promise.all(first.map(one)).then(()=>{ A.ok=!!(img.tac_top_a&&img.tac_wall_l&&img.tac_wall_r); return Promise.all(rest.map(one)); })
   .then(()=>{ A.ok=!!(img.tac_top_a&&img.tac_wall_l&&img.tac_wall_r); cbs.slice().forEach(f=>{ try{ f(); }catch(e){} }); }).catch(()=>{}); };
const BIO=["bosco","fogne","miniere","gelo","cimitero","fortezza","santuario","ponte","trono"], bdone={}, bprom={};
A.biomeNames=function(b){ const n=["tac_top_a_"+b,"tac_top_b_"+b,"tac_top_w_"+b,"tac_bg_"+b]; if(b!=="ponte"&&b!=="trono"){ n.push("tac_wall_l_"+b,"tac_wall_r_"+b); } return n; };
A.loadBiome=function(b){ if(b==="cripta"||BIO.indexOf(b)<0) return Promise.resolve(); if(bprom[b]) return bprom[b]; return bprom[b]=Promise.all(A.biomeNames(b).map(one)).then(()=>{ bdone[b]=1; }).catch(()=>{ bdone[b]=1; }); };
A.biomeReady=function(b){ return b==="cripta"||BIO.indexOf(b)<0||!!bdone[b]; };
A.gb=function(n,b){ return (b&&b!=="cripta"&&img[n+"_"+b])||img[n]||null; };
A.hasOwn=function(n,b){ return !!(b&&b!=="cripta"&&img[n+"_"+b]); };
A.on=function(f){ cbs.push(f); if(A.ok&&started&&A.loaded>=A.total-2) try{ f(); }catch(e){} };
A.off=function(f){ const i=cbs.indexOf(f); if(i>=0) cbs.splice(i,1); };
return A;
})();

/* =====================  RENDER isometrico (canvas 2D, pixel art procedurale)  ===================== */
var MRTAC_R=(function(){
"use strict";
const C=MRTAC_CORE, ZH=8, OBJ_UP=30;
const COL={bg:"#070504",ivory:"#e9dcc2",ember:"#ff5a3c",bronze:"#b98a52",blood:"#7a1a12"};

/* ---------- palette di bioma ---------- */
const BIOME={
  cripta:{stone:["#5b5662","#6f6979","#46424f","#2c2933","#3b3744"], grass:["#4c5a44","#5f7054","#3b4636","#262b22","#343b2d"], tint:"rgba(40,50,110,.16)"},
  bosco: {stone:["#6a6558","#7d7767","#524e44","#2e2a24","#3d382f"], grass:["#4d6a35","#628845","#3b5228","#2d2417","#3d301f"], tint:"rgba(30,60,20,.13)"},
  fogne: {stone:["#5a5a49","#6c6c58","#454538","#26261d","#34342a"], grass:["#4a5a38","#5d6f45","#38442a","#25251a","#33331f"], tint:"rgba(60,70,20,.15)"},
  miniere:{stone:["#6b5a4a","#7f6c59","#4f4136","#2b221b","#3a2e25"], grass:["#5a5a3a","#6e6e48","#444429","#26261a","#33331f"], tint:"rgba(140,60,10,.16)"},
  gelo:{stone:["#8fa9b8","#aac3d0","#6d8795","#3d5564","#4a6475"], grass:["#7f9fa0","#98b8b8","#62807f","#374d4d","#445c5c"], tint:"rgba(120,180,255,.14)"},
  cimitero:{stone:["#4e4b55","#615e6b","#3a3842","#24222b","#2f2d38"], grass:["#3d4a3a","#4d5d49","#2f392d","#1d241c","#273022"], tint:"rgba(70,40,120,.2)"},
  fortezza:{stone:["#6a6a72","#7e7e88","#505058","#2e2e36","#3d3d46"], grass:["#4c5a44","#5f7054","#3b4636","#262b22","#343b2d"], tint:"rgba(20,20,70,.12)"},
  santuario:{stone:["#6b7a62","#7f9076","#515f4a","#2d372a","#3b473a"], grass:["#4f7a4a","#639a5c","#3b5c38","#22331f","#2e4429"], tint:"rgba(120,210,130,.1)"},
  ponte:{stone:["#7a6a55","#8f7e66","#5c4f3d","#33291e","#443829"], grass:["#5d6a3c","#728250","#465230","#2a311c","#383f26"], tint:"rgba(190,120,60,.1)"},
  trono:{stone:["#4a3d5c","#5e4f73","#352b45","#201a2c","#2b2339"], grass:["#3f3a55","#51496b","#2e2a40","#1c1928","#262236"], tint:"rgba(130,40,170,.2)"}
};
const TERR={ /* base: [top,hi,lo,wallLeft,wallRight] oppure chiave di bioma */
  pietra:"stone", erba:"grass", rovine:"stone", bosco:"grass", colonna:"stone",
  sabbia:["#a8895c","#bd9d6d","#8a6f48","#5c4a30","#6e5a3b"],
  acqua_bassa:["#2f6670","#4d8d94","#245059","#173a42","#1e4650"],
  acqua_profonda:["#17323f","#214657","#102530","#0b1b24","#10242f"],
  palude:["#4b5436","#617043","#3a4229","#252b1b","#2f3722"],
  ghiaccio:["#7aa4b5","#a5ccd9","#5d8798","#385c6c","#456b7c"],
  brace:["#5a2a1a","#a8441e","#3a190f","#241008","#2e140b"],
  lava:["#b53b12","#ff7a2a","#7a1f08","#3a0f05","#4d1407"],
  trappola:"stone",
  precipizio:["#07060b","#0c0a12","#040308","#030206","#050409"]
};
function colorsFor(biome,tid){ let t=TERR[tid]||"stone"; if(typeof t==="string") t=(BIOME[biome]||BIOME.cripta)[t]; return t; }
function hsh(a,b,s){ let n=Math.imul(a+(s|0)*131,374761393)^Math.imul(b+7,668265263); n=Math.imul(n^(n>>>13),1274126177); return ((n^(n>>>16))>>>0)/4294967296; }

/* ---------- tile ---------- */
function px(g,x,y,w,h,c){ g.fillStyle=c; g.fillRect(x,y,w,h); }
function drawDiamond(g,cx,cy,cols,seed,opt){            // cx,cy: vertice sinistro->centro; diamante 32x16 con origine (0,cy-8)
  const top=cols[0],hi=cols[1],lo=cols[2], oy=cy-8, sty=(opt&&opt.style)||"stone", mid=shade(top,-10);
  for(let r=0;r<16;r++){
    const w=4*(Math.min(r,15-r)+1), x0=16-(w>>1);
    for(let i=0;i<w;i+=2){
      const X=x0+i, n=hsh(X,r,seed), n2=hsh(X>>2,r>>1,seed+3); let c=top;
      if(sty==="stone"){
        const u=(X-16)/2+(r-7.5), v=(r-7.5)-(X-16)/2;                // assi isometrici: lastre da quattro
        const slab=(u>0?1:0)+(v>0?2:0), sn=hsh(slab,seed,4);
        c=sn>0.68?hi:sn<0.3?mid:top;
        if(Math.abs(u)<0.8||Math.abs(v)<0.8) c=lo;                  // giunti
        else if(n>0.9) c=hi; else if(n<0.08) c=lo;
        else if(n2>0.82&&sn>0.3) c=mid;
      } else if(sty==="grass"){
        c=n2>0.7?hi:n2<0.22?lo:top; if(n>0.9) c=hi; else if(n<0.1) c=lo; else if(((X>>1)+r)%7===0&&n>0.5) c=mid;
      } else if(sty==="water"){
        const wv=(r+((X>>2)&3)+((seed&3)))%5; c=wv===0?hi:(wv===3?lo:top); if(n>0.95) c=hi;
      } else if(sty==="lava"){
        c=n2>0.55?hi:(n2<0.18?lo:top); if(n>0.82) c="#ffd36a";
      } else if(sty==="ice"){
        const dg=((X+r*2)%13===0)||((X-r*2+64)%17===0); c=dg?hi:(n2>0.75?hi:n2<0.2?lo:top);
      } else { c=n>0.86?hi:n<0.14?lo:top; }
      px(g,cx-16+X,oy+r,2,1,c);
    }
    /* smusso: bordo alto-sinistro chiaro, basso-destro scuro */
    if(r<8){ px(g,cx-16+x0,oy+r,2,1,hi); px(g,cx-16+x0+w-2,oy+r,2,1,(opt&&opt.rim)||hi); }
    else { px(g,cx-16+x0,oy+r,2,1,top); px(g,cx-16+x0+w-2,oy+r,2,1,lo); }
  }
  if(opt&&opt.shore){ /* riva scura */
    for(let r=0;r<16;r++){ const w=4*(Math.min(r,15-r)+1), x0=16-(w>>1); px(g,cx-16+x0,oy+r,2,1,lo); px(g,cx-16+x0+w-2,oy+r,2,1,lo); }
  }
}
function wallCol(g,ox,oy,x,D,cLight,cDark,seed,flip,lip){        // una colonna di parete (x in 0..15 da sinistra della faccia)
  const gx=flip?31-x:x, rb=Math.min(15,(x+16)>>1), y0=oy+rb+1, bot=shade(cDark,-14);
  for(let j=0;j<D;j++){
    let c=cLight; const course=((y0+j)>>2), t=j/Math.max(1,D);
    if(((y0+j)&3)===3) c=cDark;                                     // giunto orizzontale
    else if((((x+(course&1)*5)%10)===9)) c=cDark;                    // giunto verticale sfalsato
    else if(hsh(gx,j,seed)>0.9) c=cDark;
    else if(j<2) c=shade(cLight,flip?10:16);                         // luce sul bordo superiore
    else if(t>0.72&&((x+j)&1)===0) c=cDark;                          // ombra che scende verso il basso (dithering)
    if(lip&&j<2+(hsh(gx,seed,6)>0.6?1:0)) c=j===0?lip[0]:lip[1];     // frangia d'erba
    px(g,ox+gx,y0+j,1,1,c);
  }
  px(g,ox+gx,y0+D-1,1,1,bot);
}
const _tiles={};
function tileKey(map,biome,c){
  const n=(x,y)=>{const q=C.tacCell(map,x,y);return q?q.z:-1;};
  return biome+"|"+c.ch+(c.fx||"")+"|"+c.z+"|"+n(c.x,c.y+1)+"|"+n(c.x+1,c.y)+"|"+((c.x*7+c.y*13)%5);
}
function buildTile(map,biome,c){
  const tid=c.terrain.id, cols=colorsFor(biome,tid);
  const nS=C.tacCell(map,c.x,c.y+1), nE=C.tacCell(map,c.x+1,c.y);
  const DL=Math.max(0,(c.z-(nS?nS.z:-1))*ZH), DR=Math.max(0,(c.z-(nE?nE.z:-1))*ZH);
  const D=Math.max(DL,DR,0), cv=document.createElement("canvas"); cv.width=32; cv.height=OBJ_UP+17+D+2;
  const g=cv.getContext("2d",{willReadFrequently:true}), seed=c.x*53+c.y*17+c.z*3;
  const grassy=(tid==="erba"||tid==="bosco"), lip=grassy?[(BIOME[biome]||BIOME.cripta).grass[1],(BIOME[biome]||BIOME.cripta).grass[0]]:null;
  const P=!!(window.MRTAC_ART&&window.MRTAC_ART.ok&&window.MRTAC_ART.biomeReady(biome));
  if(!P){ for(let x=0;x<16;x++){ if(DL) wallCol(g,0,OBJ_UP,x,DL,cols[3],shade(cols[3],-18),seed,false,lip); }
  for(let x=0;x<16;x++){ if(DR) wallCol(g,0,OBJ_UP,x,DR,cols[4],shade(cols[4],-20),seed+9,true,lip); } }
  const sty=(tid==="erba"||tid==="bosco")?"grass":(tid==="acqua_bassa"||tid==="acqua_profonda"||tid==="palude")?"water":tid==="lava"?"lava":tid==="ghiaccio"?"ice":tid==="sabbia"||tid==="precipizio"?"plain":tid==="brace"?"plain":"stone";
  if(!P) drawDiamond(g,16,OBJ_UP+8,cols,seed,{shore:tid==="acqua_bassa"||tid==="acqua_profonda"||tid==="palude",style:sty});
  const h1=hsh(c.x,c.y,5), h2=hsh(c.x,c.y,9), cy=OBJ_UP+8; let light=null, shim=0;
  if(tid==="rovine"){ if(!P) drawRuin(g,16,cy,seed); }
  else if(tid==="bosco") drawTree(g,16,OBJ_UP+7,seed);
  else if(tid==="colonna"){ if(!P) drawColumn(g,16,OBJ_UP+9,seed); if(!P&&!/bosco|gelo|santuario/.test(biome)){ px(g,20,OBJ_UP-8,4,1,"#1a100c"); px(g,20,OBJ_UP-7,1,2,"#1a100c"); px(g,23,OBJ_UP-7,1,2,"#1a100c"); light={k:"amber",r:46,dx:5,dy:-18,fl:1}; } if(P&&!/bosco|gelo|santuario/.test(biome)) light={k:"amber",r:46,dx:0,dy:-22,fl:0}; }
  else if(tid==="palude"){ drawMarsh(g,16,cy,seed); shim=1; }
  else if(tid==="trappola"){ if(!P){ px(g,12,OBJ_UP+7,8,2,"#7a1a12"); px(g,14,OBJ_UP+6,4,1,"#ff5a3c"); } }
  else if(tid==="lava"){ drawLava(g,16,cy,seed); light={k:"lava",r:26,dx:0,dy:-3}; shim=2; }
  else if(tid==="ghiaccio"){ drawIce(g,16,cy,seed); if(h1>0.8) light={k:"cold",r:26,dx:0,dy:-3}; }
  else if(tid==="acqua_bassa"||tid==="acqua_profonda") shim=1;
  else if(tid==="brace"){ for(let i=0;i<6;i++){ const x=8+Math.floor(hsh(i,seed,11)*16), y=cy-4+Math.floor(hsh(i,seed,12)*8); px(g,x,y,2,1,"#ff9a3c"); px(g,x,y,1,1,"#ffd36a"); } light={k:"amber",r:34,dx:0,dy:-3}; }
  else if(tid==="erba"){ if(h1>0.5) drawTuft(g,16,cy,seed); if(h2>0.93){ px(g,11,cy-1,1,1,"#e8c46a"); px(g,12,cy-2,1,1,"#fff3b0"); px(g,20,cy+1,1,1,"#c23b2a"); } }
  else if(tid==="pietra"){
    if(biome==="cimitero"&&h1>0.8) drawGrave(g,16,cy,seed);
    else if(biome==="cimitero"&&h2>0.88){ px(g,11,cy-1,4,1,"#e9dcc2"); px(g,13,cy-2,2,2,"#f6efe0"); px(g,17,cy+1,3,1,"#c7b595"); }
    else if(biome==="trono"&&h1>0.88){ px(g,13,cy-2,6,2,"#a070e8"); px(g,15,cy-4,2,3,"#d0b0ff"); light={k:"violet",r:34,dx:0,dy:-4}; }
    else if(biome==="gelo"&&h1>0.85){ px(g,12,cy-2,3,2,"#e6f6ff"); px(g,16,cy,4,1,"#e6f6ff"); light={k:"cold",r:24,dx:0,dy:-3}; }
    else if(biome==="ponte"&&((c.x+c.y)%2===0)){ px(g,6,cy,20,1,"#33291e"); px(g,10,cy+3,12,1,"#5c4f3d"); }
    else if(biome==="miniere"&&h1>0.84){ px(g,13,cy-2,4,3,"#c8843a"); px(g,14,cy-3,2,1,"#ffd36a"); light={k:"amber",r:22,dx:0,dy:-4}; }
    else if(biome==="miniere"&&h2>0.9){ px(g,6,cy-1,20,1,"#2b1c10"); px(g,9,cy-3,2,5,"#5a3a1c"); px(g,16,cy-3,2,5,"#5a3a1c"); }
    else if(biome==="santuario"&&h1>0.86){ px(g,13,cy-2,6,1,"#7dffb0"); px(g,15,cy-4,2,5,"#7dffb0"); light={k:"green",r:32,dx:0,dy:-3}; }
    else if(biome==="fortezza"&&h1>0.9){ px(g,12,cy-3,8,6,"#5c1c1c"); px(g,14,cy-2,4,4,"#8a0f0f"); px(g,15,cy-1,2,2,"#e0a83c"); }
    else if(biome==="fogne"&&h2>0.82){ px(g,9,cy-1,10,3,"#3a5230"); px(g,11,cy-2,6,1,"#6a8a44"); shim=1; }
    else if(biome==="cripta"&&h2>0.86){ px(g,12,cy-1,5,2,"#24506e"); px(g,13,cy-2,3,1,"#4a8aa8"); shim=1; }
    else if(biome==="cripta"&&h1>0.74){ px(g,10,cy-2,3,2,"#3a5230"); px(g,13,cy-1,2,1,"#6a8a44"); px(g,19,cy+1,2,1,"#3a5230"); }
    else if(h1>0.82) drawCrack(g,16,cy,seed);
  }
  if(c.fx==="fire"){ drawFire(g,16,cy,seed); light={k:"amber",r:42,dx:0,dy:-6,fl:0}; }
  if(P) return paintTile(cv,DL,DR,tid,biome,seed,light,shim);
  return {cv, up:OBJ_UP+8, light, shim, seed};
}
const TT={erba:"#9bb868",bosco:"#8aa862",sabbia:"#e8d29a",precipizio:"#6a5a4a",brace:"#b8604a",ghiaccio:"#bcd8f0",lava:"#ff8a3c",palude:"#a8c090",acqua_profonda:"#6a82b8"};
const _tt={};
function tintedTop(name,col,flip){ const A=window.MRTAC_ART, k=name+col+flip; if(_tt[k]) return _tt[k]; const im=A.get(name), c=document.createElement("canvas"); c.width=128; c.height=64; const x=c.getContext("2d");
  x.imageSmoothingEnabled=true; if(flip){ x.translate(128,0); x.scale(-1,1); } x.drawImage(im,0,0,128,64); x.setTransform(1,0,0,1,0,0);
  if(col){ x.globalCompositeOperation="multiply"; x.fillStyle=col; x.fillRect(0,0,128,64); x.globalCompositeOperation="destination-in"; if(flip){ x.translate(128,0); x.scale(-1,1); } x.drawImage(im,0,0,128,64); x.setTransform(1,0,0,1,0,0); x.globalCompositeOperation="source-over"; }
  return _tt[k]=c; }
function block(g,T,A,fw,hh,seed,biome){ const wl=A.gb("tac_wall_l",biome), wr=A.gb("tac_wall_r",biome), cy=OBJ_UP+8;
  function face(im,x0,y0,sl,w){ if(!im) return; for(let y=0;y<hh;y+=16){ const q=Math.min(16,hh-y); g.setTransform(T,sl*T,0,T,x0*T,(y0+y)*T); g.drawImage(im,0,0,im.width,im.height*q/16,0,0,w,q+0.3); } g.setTransform(1,0,0,1,0,0); }
  g.fillStyle="rgba(0,0,0,.28)"; g.beginPath(); g.moveTo(16*T,(cy-fw/2+1)*T); g.lineTo((16+fw+2)*T,(cy+1)*T); g.lineTo(16*T,(cy+fw/2+3)*T); g.lineTo((16-fw-2)*T,(cy+1)*T); g.closePath(); g.fill();
  face(wl,16-fw,cy-hh,0.5,fw); face(wr,16,cy-hh+fw/2,-0.5,fw);
  const tpn=A.hasOwn("tac_top_b",biome)?"tac_top_b_"+biome:"tac_top_b", tp=tintedTop(tpn,"#c8c0b0",(seed&1)?1:0); g.drawImage(tp,(16-fw)*T,(cy-hh-fw/2)*T,2*fw*T,fw*T); }
function paintTile(pc,DL,DR,tid,biome,seed,light,shim){
  const A=window.MRTAC_ART, T=4, Hh=pc.height, h=document.createElement("canvas"); h.width=32*T; h.height=Hh*T;
  const g=h.getContext("2d"); g.imageSmoothingEnabled=true; g.imageSmoothingQuality="high";
  const wl=A.gb("tac_wall_l",biome), wr=A.gb("tac_wall_r",biome);
  function wall(im,x0,y0,sl,H){ if(!im||!H) return; for(let y=0;y<H;y+=16){ const hh=Math.min(16,H-y); g.setTransform(T,sl*T,0,T,x0*T,(y0+y)*T); g.drawImage(im,0,0,im.width,im.height*hh/16,0,0,16,hh+0.3); } g.setTransform(1,0,0,1,0,0); }
  wall(wl,0,OBJ_UP+8,0.5,DL); wall(wr,16,OBJ_UP+16,-0.5,DR);
  const water=(tid==="acqua_bassa"||tid==="acqua_profonda"||tid==="palude");
  const own=A.hasOwn("tac_top_a",biome), liquid=water||(own&&(tid==="lava"||tid==="ghiaccio"));
  const base=liquid?"tac_top_w":(((seed*7)%5)<3?"tac_top_a":"tac_top_b"), nm=own?base+"_"+biome:base, top=A.get(nm)?tintedTop(nm,own?"":(TT[tid]||""),(seed&1)?1:0):null;
  if(top) g.drawImage(top,0,OBJ_UP*T,128,64);
  function spr(n,bw,sc,cx,by){ const im=A.get("prop_"+n); if(!im) return false; const w=bw?bw*T:im.width*sc, hh=im.height*(w/im.width); g.imageSmoothingEnabled=true; g.drawImage(im,cx*T-w/2,by*T-hh,w,hh); return true; }
  const sh=((seed*2654435761)>>>0)%1000;
  let done=false;
  if(tid==="trappola"){ const L=["spuntoni","glifo","fossa","piastra","fiamma","ruota"]; const n=L[sh%6]; done=spr(n,n==="ruota"||n==="fiamma"?30:32,0,16,OBJ_UP+16.5); }
  else if(tid==="rovine"&&sh%2===0){ const p=/miniere/.test(biome)?(sh%4===0?"barile":"cassa"):/gelo|santuario/.test(biome)?"cristallo":/bosco|fogne/.test(biome)?"funghi":null; if(p){ const wd={barile:13,cassa:16,cristallo:17,funghi:15}[p]; done=spr(p,wd,0,16,OBJ_UP+12); } }
  if(!done){ if(tid==="rovine") block(g,T,A,15,11,seed,biome); else if(tid==="colonna") block(g,T,A,8.5,26,seed,biome); }
  g.drawImage(pc,0,0,32*T,Hh*T);
  return {cv:h,hr:T,up:OBJ_UP+8,light,shim,seed};
}
function shade(hex,d){ const n=parseInt(hex.slice(1),16); let r=(n>>16)+d,g=((n>>8)&255)+d,b=(n&255)+d; r=Math.max(0,Math.min(255,r));g=Math.max(0,Math.min(255,g));b=Math.max(0,Math.min(255,b)); return "#"+((1<<24)|(r<<16)|(g<<8)|b).toString(16).slice(1); }
function drawTree(g,cx,by,seed){
  px(g,cx-1,by-8,3,9,"#2a1d12"); px(g,cx,by-8,1,9,"#3d2a18");
  const L=[["#17301b",9,7,-26],["#244a26",11,8,-22],["#2f6232",9,7,-17],["#3d7a3d",7,5,-14]];
  L.forEach(([c,w,h,y])=>{ px(g,cx-(w>>1),by+y,w,h,c); px(g,cx-(w>>1)+1,by+y-1,w-2,1,c); });
  px(g,cx-5,by-16,10,5,"#244a26"); px(g,cx-3,by-27,6,3,"#2f6232"); px(g,cx-4,by-22,2,1,"#5a9a4a"); px(g,cx+1,by-19,2,1,"#5a9a4a"); px(g,cx-3,by-13,2,1,"#5a9a4a");
  px(g,cx+3,by-15,3,2,"#17301b");
}
function drawRuin(g,cx,cy,seed){
  px(g,cx-9,cy-9,8,9,"#2e2a26"); px(g,cx-8,cy-10,7,9,"#7c7468"); px(g,cx-8,cy-10,7,2,"#9d9486"); px(g,cx-4,cy-7,2,4,"#4f483f");
  px(g,cx+2,cy-6,6,6,"#2e2a26"); px(g,cx+3,cy-7,5,6,"#6d665b"); px(g,cx+3,cy-7,5,1,"#8b8374");
  px(g,cx-2,cy-2,3,2,"#8b8374"); px(g,cx-1,cy-1,1,1,"#4f483f");
}
function drawGrave(g,cx,cy,seed){ px(g,cx-4,cy-9,8,10,"#24222b"); px(g,cx-3,cy-10,6,10,"#8c8a96"); px(g,cx-3,cy-10,6,1,"#b0aebc"); px(g,cx-1,cy-8,2,5,"#4a4852"); px(g,cx-3,cy-6,6,1,"#4a4852"); }
function drawColumn(g,cx,by,seed){
  px(g,cx-6,by-2,12,3,"#2a2622"); px(g,cx-5,by-3,10,3,"#8a8272"); px(g,cx-5,by-3,10,1,"#a69d8b");
  px(g,cx-4,by-27,8,25,"#2a2622"); px(g,cx-3,by-27,6,25,"#9a917f"); px(g,cx-3,by-27,2,25,"#b9b09c"); px(g,cx+1,by-27,2,25,"#6f685a");
  for(let y=by-24;y<by-5;y+=5) px(g,cx-3,y,6,1,"#6f685a");
  px(g,cx-6,by-30,12,3,"#2a2622"); px(g,cx-5,by-30,10,2,"#b9b09c"); px(g,cx-4,by-29,8,1,"#d3cab4");
}
function drawMarsh(g,cx,cy,seed){ for(let i=0;i<5;i++){ const x=cx-10+Math.floor(hsh(i,seed,1)*20), y=cy-4+Math.floor(hsh(i,seed,2)*8); px(g,x,y,2,1,"#7d8a4c"); px(g,x+1,y-1,1,1,"#a9b86a"); } px(g,cx-1,cy-2,1,4,"#8a7a3a"); }
function drawLava(g,cx,cy,seed){ for(let i=0;i<4;i++){ const x=cx-9+Math.floor(hsh(i,seed,3)*18), y=cy-4+Math.floor(hsh(i,seed,4)*8); px(g,x,y,3,1,"#ffd36a"); px(g,x+1,y-1,1,1,"#fff2b0"); } }
function drawIce(g,cx,cy,seed){ px(g,cx-6,cy-2,5,1,"#e6f6ff"); px(g,cx+1,cy+1,4,1,"#e6f6ff"); px(g,cx-2,cy+2,1,1,"#fff"); }
function drawFire(g,cx,cy,seed){ for(let i=0;i<5;i++){ const x=cx-9+Math.floor(hsh(i,seed,7)*18), y=cy-2+Math.floor(hsh(i,seed,8)*6); px(g,x,y-4,3,5,"#ff7a2a"); px(g,x+1,y-6,1,3,"#ffd36a"); px(g,x+1,y-2,1,2,"#fff2b0"); } }
function drawCrack(g,cx,cy,seed){ px(g,cx-4,cy-2,2,1,"#2a2730"); px(g,cx-2,cy-1,2,1,"#2a2730"); px(g,cx,cy,3,1,"#2a2730"); }
function drawTuft(g,cx,cy,seed){ const x=cx-8+Math.floor(hsh(seed,1,1)*14); px(g,x,cy-2,1,3,"#7aa04a"); px(g,x+1,cy-3,1,3,"#8ab85a"); px(g,x+2,cy-1,1,2,"#7aa04a"); }

/* ---------- pattern di evidenziazione (evidenziazioni per forme, non solo colore) ---------- */
const HLK={move:1,range:2,target:3,area:4,danger:5,sel:6,ally:7};
function mkHL(kind){
  const cv=document.createElement("canvas"); cv.width=32; cv.height=16; const g=cv.getContext("2d",{willReadFrequently:true});
  const cols={8:["rgba(255,210,70,.26)","#ffd860"],9:["rgba(90,255,150,.30)","#7dffb0"],10:["rgba(120,150,255,.26)","#a8c0ff"],1:["rgba(70,170,255,.30)","#8fd0ff"],2:["rgba(255,184,70,.10)","#ffc860"],3:["rgba(255,70,50,.38)","#ff7a5c"],4:["rgba(255,60,40,.26)","#ff5a3c"],5:["rgba(160,30,40,.34)","#c84b4b"],6:["rgba(255,255,255,.16)","#ffffff"],7:["rgba(90,220,140,.24)","#8fe8b0"]}[kind];
  for(let r=0;r<16;r++){ const w=4*(Math.min(r,15-r)+1), x0=16-(w>>1);
    g.fillStyle=cols[0]; g.fillRect(x0,r,w,1);
    g.fillStyle=cols[1]; g.fillRect(x0,r,2,1); g.fillRect(x0+w-2,r,2,1);
    for(let i=2;i<w-2;i++){ const X=x0+i; let on=false;
      if(kind===1) on=((X+r)%4===0)&&(r%2===0);            // punti
      else if(kind===2) on=false;        // tratti
      else if(kind===3||kind===4) on=((X-r)%6===0&&r%2===1) ; // croci
      else if(kind===5) on=((X+r)%5===0);                    // diagonali
      else if(kind===7) on=((X%4===0)&&(r%4===2));           // losanghe
      else if(kind===8) on=((X+r)%6===0&&r%2===0);
      else if(kind===9) on=(X%4===0&&r%4===1);
      else if(kind===10) on=((X-r)%8===0&&r%2===1);
      if(on){ g.fillStyle=cols[1]; g.fillRect(X,r,1,1); } } }
  if(kind===3||kind===4){ g.fillStyle=cols[1]; g.fillRect(14,7,4,2); g.fillRect(15,6,2,4); }
  return cv;
}
let HLS=null;

/* ---------- font bitmap 3x5 ---------- */
const GL={"0":"111101101101111","1":"010110010010111","2":"111001111100111","3":"111001111001111","4":"101101111001001","5":"111100111001111","6":"111100111101111","7":"111001010010010","8":"111101111101111","9":"111101111001111","-":"000000111000000","+":"000010111010000",
 "M":"101111111101101","I":"111010010010111","S":"111100111001111","C":"111100100100111","R":"110101110101101","T":"111010010010010","K":"101101110101101","O":"111101101101111","!":"010010010000010","P":"111101111100100","F":"111100110100100","A":"010101111101101","E":"111100110100111","V":"101101101101010","L":"100100100100111","D":"110101101101110","H":"101101111101101","N":"111101101101101","U":"101101101101111","B":"110101110101110","G":"111100101101111","Y":"101101010010010","/":"001001010100100"," ":"000000000000000","W":"101101111111101","X":"101101010101101","Z":"111001010100111","J":"001001001101111","Q":"111101101111001","%":"101001010100101",".":"000000000000010","'":"010010000000000"};
function text(g,s,x,y,col,sc){ sc=sc||1; for(let n=0;n<s.length;n++){ const gl=GL[s[n].toUpperCase()]; if(!gl) continue; g.fillStyle=col; for(let i=0;i<15;i++) if(gl[i]==="1") g.fillRect(x+(n*4+(i%3))*sc,y+((i/3)|0)*sc,sc,sc); } }
function textO(g,s,x,y,col,sc){ sc=sc||1; const o="#0b0706"; text(g,s,x-sc,y,o,sc);text(g,s,x+sc,y,o,sc);text(g,s,x,y-sc,o,sc);text(g,s,x,y+sc,o,sc);text(g,s,x+sc,y+sc,o,sc);text(g,s,x-sc,y-sc,o,sc); text(g,s,x,y,col,sc); }

/* ---------- istanza del renderer ---------- */
function create(host, opt){
  opt=opt||{}; const PADR=Math.max(0,opt.padRight|0); /* 1.10.1: spazio a destra occupato dai comandi */
  const R={}, wrap=host;
  const cv=document.createElement("canvas"), ov=document.createElement("canvas");
  cv.className="tac-cv"; ov.className="tac-ov"; wrap.appendChild(cv); wrap.appendChild(ov);
  const g=cv.getContext("2d",{alpha:false,willReadFrequently:true}), og=ov.getContext("2d");
  g.imageSmoothingEnabled=false;
  let st=null,map=null,biome="cripta",tiles=null,S=2,W=195,H=235,cssW=390,cssH=470,dpr=1;
  const cam={x:0,y:0,tx:0,ty:0}; let raf=0,last=0,userS=0,auto=true,panned=false;
  const vis=new Map();                     // id -> stato visivo {x,y,z,f,hp,alpha,flash,off,ox,oy,walk}
  const hl=new Map();                      // "x,y" -> kind
  let showZ=false; let marks=new Map(); let badges=null; let tileTip=true; let cursor=null, marker=null, pathLine=null, facingArrows=null, shake=0, shakeT=0, bannerT=null;
  const q=[]; let cur=null, speed=1, idleCb=null, notify=false;
  const NP=160, parts={n:NP,x:new Float32Array(NP),y:new Float32Array(NP),vx:new Float32Array(NP),vy:new Float32Array(NP),life:new Float32Array(NP),max:new Float32Array(NP),sz:new Uint8Array(NP),kd:new Uint8Array(NP),col:new Array(NP).fill("#fff"),on:new Uint8Array(NP)};
  const floats=[]; for(let i=0;i<24;i++) floats.push({on:0,s:"",x:0,y:0,t:0,col:"#fff",sc:1,crit:false});
  const fxs=[]; for(let i=0;i<24;i++) fxs.push({on:0,k:"",x:0,y:0,t:0,d:1,col:"#fff",col2:"#fff",a:0,b:0,ang:0});
  const dls=[]; for(let i=0;i<10;i++) dls.push({on:0,x:0,y:0,r:0,k:"white",t:0,d:1,a:1});
  const amb={n:28,x:new Float32Array(28),y:new Float32Array(28),vx:new Float32Array(28),vy:new Float32Array(28),ph:new Float32Array(28)};
  let ovDirty=true, frames=0, lights=[], fxLevel=(opt.fx==="low")?"low":"full", autoOk=true, muted=false, introT=-1, introLabel="Battaglia", introSub="", bannerAge=0, auraT=0, tmr=0, lowT=0, drawEma=0;
  const reduced=!!(window.matchMedia&&window.matchMedia("(prefers-reduced-motion: reduce)").matches);
  const lvl=()=>fxLevel==="full"&&autoOk;
  let rot=0;
  const rcx=(x,y)=>rot===0?x:rot===1?map.h-1-y:rot===2?map.w-1-x:y, rcy=(x,y)=>rot===0?y:rot===1?x:rot===2?map.h-1-y:map.w-1-x;
  const ux=(X,Y)=>rot===0?X:rot===1?Y:rot===2?map.w-1-X:map.w-1-Y, uy=(X,Y)=>rot===0?Y:rot===1?map.h-1-X:rot===2?map.h-1-Y:X;
  const rdep=(x,y)=>rcx(x,y)+rcy(x,y);
  const proj=(x,y,z)=>{ if(!rot||!map) return {x:(x-y)*16,y:(x+y)*8-z*ZH}; const X=rcx(x,y), Y=rcy(x,y); return {x:(X-Y)*16,y:(X+Y)*8-z*ZH}; };
  function effCell(x,y){ const c=map.cells[y][x], o=st&&st.tov&&st.tov[x+","+y]; if(!o) return c; return Object.assign({},c,{ch:o.ch,fx:o.fx||"",terrain:C.tacTerrOf(o.ch,o.fx)}); }
  function tileAt(x,y){ const c=effCell(x,y), k=tileKey(map,biome,c); return _tiles[k]||(_tiles[k]=buildTile(map,biome,c)); }
  let castFx=null, trapMap=new Map();
  const cellZ=(x,y)=>{const c=C.tacCell(map,Math.round(x),Math.round(y));return c?c.z:0;};

  R.setBattle=function(state){
    st=state; map=C.tacMapOf(st.mapId); biome=C.TAC_MAPS[st.mapId].biome||"cripta";
    HLS=HLS||{}; [1,2,3,4,5,6,7,8,9,10].forEach(k=>{ if(!HLS[k]) HLS[k]=mkHL(k); });
    try{ const A_=window.MRTAC_ART; if(A_&&!A_.biomeReady(biome)){ const b0=biome; A_.loadBiome(b0).then(()=>{ if(st&&biome===b0) R.artReady(); }); } }catch(e){}
    tiles=[]; for(let y=0;y<map.h;y++){ for(let x=0;x<map.w;x++){ tiles.push(tileAt(x,y)); } }
    vis.clear(); st.units.forEach(u=>R.syncUnit(u)); castFx=null; auto=true; panned=false;
    hl.clear(); q.length=0; cur=null; floats.forEach(f=>f.on=0); parts.on.fill(0); fxs.forEach(f=>f.on=0); dls.forEach(f=>f.on=0); collectLights(); fogCv=null; vigCv=null; bannerT=null; bannerAge=0;
    { const ap=AMBP[biome]||AMBP.cripta; for(let i=0;i<amb.n;i++){ amb.x[i]=Math.random()*W; amb.y[i]=Math.random()*H; amb.vx[i]=ap[1]*(0.5+Math.random()); amb.vy[i]=ap[2]*(0.5+Math.random()); amb.ph[i]=Math.random()*6.28; } }
    const a=st.units.find(u=>u.id===st.active)||st.units[0]; R.centerOn(a.x,a.y,true); wake();
  };
  R.artReady=function(){ try{ if(window.MRTAC&&MRTAC.M&&MRTAC.M.portraits) MRTAC.M.portraits={}; }catch(e){} if(!st||!map) return; for(const k in _tiles) delete _tiles[k]; tiles=[]; for(let y=0;y<map.h;y++){ for(let x=0;x<map.w;x++){ tiles.push(tileAt(x,y)); } } collectLights(); bgCv=null; if(opt.onArt) try{ opt.onArt(); }catch(e){} wake(); };
  try{ if(window.MRTAC_ART){ window.MRTAC_ART.on(R.artReady); window.MRTAC_ART.load(); } }catch(e){}
  R.syncUnit=function(u){ const z=cellZ(u.x,u.y); let ph=0; const sid=String(u.id); for(let i=0;i<sid.length;i++) ph=(ph*31+sid.charCodeAt(i))%997; vis.set(u.id,{x:u.x,y:u.y,z:z,f:u.f,hp:u.hp,gh:u.hp,alpha:u.alive?1:0,flash:0,ox:0,oy:0,walk:0,jump:0,pp:0,pt:0,rot:0,ph}); };
  R.rebuildTile=function(x,y){ if(!map||!tiles) return; tiles[y*map.w+x]=tileAt(x,y); collectLights(); wake(); };
  R.syncAll=function(){ st.units.forEach(u=>R.syncUnit(u)); wake(); };
  R.vis=vis;
  R.size=function(w,h){
    cssW=Math.max(100,w|0); cssH=Math.max(100,h|0);
    const big=cssW>=720&&cssH>=420; S=userS||(big?3:2);
    if(!userS && big && (cssW/3<200)) S=2;
    if(auto&&map) S=fitS();
    W=Math.max(60,Math.floor(cssW/S)); H=Math.max(60,Math.floor(cssH/S));
    dpr=Math.min(2,window.devicePixelRatio||1);
    const HRf=Math.max(1,Math.min(4,S*Math.min(2,dpr))); cv.width=Math.round(W*HRf); cv.height=Math.round(H*HRf); cv.style.width=(W*S)+"px"; cv.style.height=(H*S)+"px";
    cv.style.left=Math.floor((cssW-W*S)/2)+"px"; cv.style.top=Math.floor((cssH-H*S)/2)+"px";
    ov.width=Math.round(cssW*dpr); ov.height=Math.round(cssH*dpr); ov.style.width=cssW+"px"; ov.style.height=cssH+"px";
    g.imageSmoothingEnabled=false; vigCv=null; ovDirty=true;
    if(map){ if(auto&&!panned){ const b=bounds(); if(fitsAll()){ cam.tx=cam.x=(b.x0+b.x1)/2+ox(); cam.ty=cam.y=(b.y0+b.y1)/2; } else if(!focusUnits()){ const a=st&&(st.units.find(u=>u.id===st.active)||st.units[0]); if(a) R.centerOn(a.x,a.y,true); } } clamp(); wake(); }
  };
  /* adattamento automatico: scala a tutta la griglia (intera se entra, altrimenti 1x) */
  function fitS(){ const b=bounds(), pad=6, fs=Math.min((cssW-PADR-pad*2)/(b.x1-b.x0),(cssH-pad*2)/(b.y1-b.y0)); return fs>=2?Math.min(3,Math.floor(fs)):2; }
  /* v1.177: inquadratura iniziale: se tutte le unità entrano nello schermo, centra il gruppo (eroi + nemici), altrimenti l'unità attiva */
  function focusUnits(){ if(!st||!st.units||!st.units.length) return false; let x0=1e9,y0=1e9,x1=-1e9,y1=-1e9; st.units.forEach(u=>{ if(u.hp!=null&&u.hp<=0) return; const p=proj(u.x,u.y,cellZ(u.x,u.y)); x0=Math.min(x0,p.x);x1=Math.max(x1,p.x);y0=Math.min(y0,p.y);y1=Math.max(y1,p.y); }); if(x0>x1) return false; if((x1-x0+72)*S>cssW-PADR||(y1-y0+60)*S>cssH){ /* non entrano tutti: eroe attivo + nemico più vicino */
      const A=st.units.find(u=>u.id===st.active)||st.units[0]; if(!A) return false; let best=null,bd=1e9; st.units.forEach(u=>{ if(u===A||(u.hp!=null&&u.hp<=0)||!!u.ally===!!A.ally) return; const d=Math.abs(u.x-A.x)+Math.abs(u.y-A.y); if(d<bd){bd=d;best=u;} }); if(!best) return false;
      const pa=proj(A.x,A.y,cellZ(A.x,A.y)), pb=proj(best.x,best.y,cellZ(best.x,best.y)); if((Math.abs(pa.x-pb.x)+72)*S>cssW-PADR||(Math.abs(pa.y-pb.y)+60)*S>cssH) return false;
      cam.tx=cam.x=(pa.x+pb.x)/2+ox(); cam.ty=cam.y=(pa.y+pb.y)/2-6; return true; } cam.tx=cam.x=(x0+x1)/2+ox(); cam.ty=cam.y=(y0+y1)/2-6; return true; }
  function fitsAll(){ const b=bounds(); return (b.x1-b.x0)*S<=cssW-PADR+1&&(b.y1-b.y0)*S<=cssH+1; }
  R.fit=function(){ auto=true; panned=false; userS=0; R.size(cssW,cssH); if(!fitsAll()&&st&&!focusUnits()){ const a=st.units.find(u=>u.id===st.active)||st.units[0]; if(a) R.centerOn(a.x,a.y,true); } wake(); };
  R.onRot=null; R.rotate=function(dir){ rot=((rot+(dir||1))%4+4)%4; auto=true; panned=false; R.size(cssW,cssH); const a=st&&(st.units.find(u=>u.id===st.active)||st.units[0]); if(a) R.centerOn(a.x,a.y,true); wake(); if(R.onRot) try{ R.onRot(rot); }catch(e){} return rot; };
  R.getRot=()=>rot;
  R.getS=()=>S; R.setZoom=function(z){ auto=false; userS=z|0; R.size(cssW,cssH); };
  R.cycleZoom=function(){ const order=[1,2,3]; const i=order.indexOf(Math.round(S)); auto=false; userS=order[(i+1)%3]; R.size(cssW,cssH); return userS; };
  function bounds(){ let zm=0; for(let y=0;y<map.h;y++) for(let x=0;x<map.w;x++){ const c=map.cells[y][x]; if(c&&c.z>zm) zm=c.z; } const rw=rot%2?map.h:map.w, rh=rot%2?map.w:map.h; return {x0:-(rh-1)*16-18,x1:(rw-1)*16+18,y0:-zm*ZH-24,y1:(rw+rh-2)*8+30}; }
  function clamp(){ const b=bounds(); const cl=(v,a,bb,half)=>{ if(bb-a<=half*2) return (a+bb)/2; return Math.max(a+half-12,Math.min(bb-half+12,v)); };
    cam.tx=cl(cam.tx-ox(),b.x0,b.x1,W/2-ox())+ox(); cam.ty=cl(cam.ty,b.y0,b.y1,H/2); }
  function ox(){ return PADR/(2*S); }
  R.centerOn=function(x,y,snap){ const z=cellZ(x,y), p=proj(x,y,z); cam.tx=p.x+ox(); cam.ty=p.y-6; clamp(); if(snap){cam.x=cam.tx;cam.y=cam.ty;} wake(); };
  R.panBy=function(dxCss,dyCss){ panned=true; cam.tx-=dxCss/S; cam.ty-=dyCss/S; clamp(); cam.x=cam.tx; cam.y=cam.ty; wake(); };
  R.setMarks=function(m){ marks.clear(); if(m) m.forEach((v,k)=>marks.set(k,v)); wake(); };
  R.setHL=function(m){ hl.clear(); if(m) m.forEach((v,k)=>hl.set(k,v)); wake(); };
  R.addHL=function(k,v){ hl.set(k,v); wake(); };
  R.setShowZ=function(v){ showZ=!!v; ovDirty=true; wake(); }; R.getShowZ=function(){ return showZ; };
  R.setCursor=function(c){ cursor=c; wake(); };
  R.setMarker=function(id){ marker=id; wake(); };
  R.setPath=function(p){ pathLine=p; wake(); };
  R.setFacingArrows=function(a){ facingArrows=a; wake(); };
  R.setTileTip=function(v){ tileTip=!!v; ovDirty=true; wake(); };
  R.setBadges=function(b){ badges=(b&&b.length)?b:null; ovDirty=true; wake(); };
  R.setSpeed=function(s){ speed=s; };
  R.setIdle=function(f){ idleCb=f; };
  R.busy=()=>!!cur||q.length>0;
  /* conversione schermo: css (relativo al contenitore) -> cella */
  function s2w(cx,cy){ const lx=cx/S-(W-W)/2, ly=cy/S; return {x:lx-W/2+Math.round(cam.x),y:ly-H/2+Math.round(cam.y)}; }
  R.hit=function(cssX,cssY){
    const p=s2w(cssX-parseFloat(cv.style.left),cssY-parseFloat(cv.style.top));
    /* prima le unita' (sprite 16x24 sopra i piedi) */
    let bu=null,bd=-1;
    st.units.forEach(u=>{ if(!u.alive) return; const v=vis.get(u.id); const q2=proj(v.x,v.y,v.z); const dx=p.x-q2.x, dy=p.y-(q2.y+2);
      if(Math.abs(dx)<=13 && dy>=-40 && dy<=6){ const d=rdep(v.x,v.y); if(d>bd){bd=d;bu=u;} } });
    if(bu) return {x:bu.x,y:bu.y,unit:bu};
    let best=null,bk=-1; const tol=0.12;
    for(let y=0;y<map.h;y++) for(let x=0;x<map.w;x++){
      const c=map.cells[y][x], q2=proj(x,y,c.z), dx=Math.abs(p.x-q2.x), dy=p.y-q2.y;
      const D=(c.z+1)*ZH; let ay=dy<=0?-dy:Math.max(0,dy-D)*1; if(dy>0&&dy<=D) ay=0;
      if(dx/16+ay/8<=1+tol){ const k=rdep(x,y)*100+c.z; if(k>bk){bk=k;best=c;} } }
    if(!best) return null;
    return {x:best.x,y:best.y,unit:C.tacAt(st,best.x,best.y)};
  };
  R.cellCss=function(x,y){ const z=cellZ(x,y), q2=proj(x,y,z); return {x:(W/2+q2.x-Math.round(cam.x))*S+parseFloat(cv.style.left), y:(H/2+q2.y-Math.round(cam.y))*S+parseFloat(cv.style.top)}; };

  /* ---------- particelle, forme, luci e testi ---------- */
  const GR=[0.03,-0.012,-0.004,0.05,-0.012,0,0.045,0.012,0], LF=[260,520,700,420,700,420,420,800,500], LFR=[260,420,500,300,300,0,200,300,200];
  function emit(x,y,n,col,spd,up,kind){
    kind=kind|0; n=Math.ceil(n*(lvl()?1:0.55));
    for(let i=0;i<parts.n&&n>0;i++){ if(parts.on[i]) continue; parts.on[i]=1; parts.x[i]=x+(Math.random()-0.5)*2; parts.y[i]=y;
      const a=Math.random()*6.283, s=(0.2+Math.random())*(spd||1); parts.vx[i]=Math.cos(a)*s; parts.vy[i]=Math.sin(a)*s*(kind===3||kind===8?0.9:1)-(up||0.6);
      if(kind===5){ parts.vx[i]*=0.5; parts.vy[i]*=0.5; }
      parts.life[i]=parts.max[i]=LF[kind]+Math.random()*LFR[kind]; parts.col[i]=col; parts.sz[i]=Math.random()<0.3?2:1; parts.kd[i]=kind; n--; } wake();
  }
  function addFloat(s,x,y,col,sc,crit){ for(const f of floats){ if(f.on) continue; f.on=1; f.s=s; f.x=x; f.y=y; f.t=0; f.col=col; f.sc=sc||1; f.crit=!!crit; break; } wake(); }
  function addFx(k,x,y,d,col,col2,a,b,ang){ for(const f of fxs){ if(f.on) continue; f.on=1; f.k=k; f.x=x; f.y=y; f.t=0; f.d=d; f.col=col; f.col2=col2||"#fff"; f.a=a||0; f.b=b||0; f.ang=ang||0; break; } wake(); }
  function addLight(x,y,r,k,d,a){ if(!lvl()&&r>0&&k!=="white"&&k!=="heal") d=Math.min(d,200); for(const l of dls){ if(l.on) continue; l.on=1; l.x=x; l.y=y; l.r=r; l.k=k; l.t=0; l.d=d; l.a=a==null?1:a; break; } wake(); }
  function snd(n){ if(muted||!opt.sfx) return; try{ opt.sfx(n); }catch(e){} }
  function hap(ms){ if(muted||!opt.haptic) return; try{ opt.haptic(ms); }catch(e){} }
  function kickN(n,t){ if(reduced) return; shake=n; shakeT=t; }
  R.kick=function(n){ kickN(n||4,260); wake(); };
  function elemFx(el,x,y,big){
    const n=big?1.5:1;
    if(el==="fiamma"){ emit(x,y-8,9*n,"#ff9b38",1.2,0.8,1); emit(x,y-8,5,"#ffd477",0.8,0.7,1); emit(x,y-6,3,"#3a2a28",0.5,0.4,2); addFx("ring",x,y-2,380,"#ff572e","#ffd477",3,15*n); addLight(x,y-8,64,"amber",360); }
    else if(el==="gelo"){ emit(x,y-8,8*n,"#bdefff",1.4,0.3,3); emit(x,y-10,4,"#f4ffff",0.5,0.2,5); addFx("ring",x,y-2,420,"#8debff","#f4ffff",3,14*n); addLight(x,y-8,54,"cold",420); }
    else if(el==="fulmine"){ addFx("bolt",x,y-4,220,"#b6a1ff","#ffffff",(x*7+y*3)&255,0); emit(x,y-8,8*n,"#e5dbff",1.8,0.2,0); addLight(x,y-10,78,"white",200); }
    else if(el==="marea"){ emit(x,y-8,10*n,"#36b9ce",1.0,0.9,6); emit(x,y-8,4,"#a4f1e9",0.8,0.6,6); addFx("ring",x,y-2,460,"#36b9ce","#a4f1e9",3,15*n); addLight(x,y-8,48,"cold",360,0.7); }
    else if(el==="radice"){ addFx("spikes",x,y,520,"#394d32","#b1a65b",13,0); emit(x,y-6,6*n,"#718b43",0.9,0.5,7); }
    else if(el==="morte"||el==="ombra"){ emit(x,y-8,8*n,"#a17ac0",1.1,0.2,8); emit(x,y-8,4,"#57416f",0.5,0.4,2); addFx("ring",x,y-2,440,"#57416f","#a17ac0",14*n,3); addLight(x,y-8,56,"violet",420); }
    else if(el==="luce"){ emit(x,y-10,7*n,"#fff4cf",0.7,0.7,5); addFx("pillar",x,y,520,"#ffe29a","#ffffff",12,52); addLight(x,y-10,70,"white",480); }
    else { emit(x,y-8,8*n,"#e9c18a",1.3,0.5,0); addFx("ring",x,y-2,300,"#d18a55","#e9c18a",2,11*n); addLight(x,y-8,36,"amber",200,0.6); }
  }
  function healFx(x,y){ emit(x,y-6,9,"#9be8a8",0.7,0.8,4); emit(x,y-6,4,"#e8fff0",0.5,0.9,5); addFx("ring",x,y-2,520,"#8fe8a0","#e8fff0",3,13); addFx("pillar",x,y,520,"#8fe8a0","#e8fff0",10,46); addLight(x,y-10,56,"heal",520); }

  /* ---------- coda di animazioni ---------- */
  const DUR={move:150,atk:260,hit:300,ko:600,turn:260,float:750,banner:1500};
  const TAC_STATUS_COL={bruciatura:"#ff9a3c",veleno:"#9be84a",sanguinamento:"#e0463c",congelamento:"#bfe6ff",paralisi:"#ffe85a",cecita:"#c8c8d8",silenzio:"#c8b0e8",paura:"#b090d8",prono:"#e8d8b0",rallentato:"#8ab0e0",debolezza:"#c8a890",fragilita:"#e8a0a0",immobile:"#d8b878",marchio:"#ff7a5c",provocato:"#ffb04a",rigenerazione:"#9be8a8",benedizione:"#fff3b0",velocizzato:"#8fe8f0",accelerato:"#8fe8f0"};
  R.play=function(events){
    notify=true;
    for(const e of events){
      if(e.t==="move") q.push({k:"move",e,t:0,d:DUR.move*e.path.length});
      else if(e.t==="undo") q.push({k:"snap",e,t:0,d:1});
      else if(e.t==="attack") q.push({k:"atk",e,t:0,d:DUR.atk+(e.kind!=="melee"?140:0),done:0});
      else if(e.t==="ko") q.push({k:"ko",e,t:0,d:DUR.ko});
      else if(e.t==="turn") q.push({k:"turn",e,t:0,d:DUR.turn});
      else if(e.t==="wait") q.push({k:"face",e,t:0,d:1});
      else if(e.t==="end") q.push({k:"banner",e,t:0,d:DUR.banner});
      else if(e.t==="cast") q.push({k:"cast",e,t:0,d:e.rk==="se"?330:430,done:0});
      else if(e.t==="dmg") q.push({k:"dmg",e,t:0,d:e.chain?140:200,done:0});
      else if(e.t==="dot"||e.t==="heal") q.push({k:e.t,e,t:0,d:230,done:0});
      else if(e.t==="push"||e.t==="tp"||e.t==="leap") q.push({k:"jump",e,t:0,d:e.t==="push"?200:e.t==="tp"?320:380,done:0});
      else if(e.t==="terrain") q.push({k:"terr",e,t:0,d:200,done:0});
      else if(e.t==="revive"||e.t==="summon"||e.t==="gone"||e.t==="flee") q.push({k:"life",e,t:0,d:340,done:0});
      else if(e.t==="status"||e.t==="buff"||e.t==="react"||e.t==="fail"||e.t==="skip"||e.t==="trap"||e.t==="trapset"||e.t==="boom"||e.t==="standup") q.push({k:"note",e,t:0,d:e.t==="boom"?340:e.t==="status"&&!e.on?1:260,done:0});
    }
    q.push({k:"sync",e:{},t:0,d:1});
    wake();
  };
  R.skip=function(){ speed=0; };
  function sp(){ return speed===0?0.0001:speed; }
  function stepAnim(dt){
    if(!cur&&q.length){ cur=q.shift(); start(cur); }
    if(!cur) return;
    if(speed===0){ muted=true; finish(cur); cur=null; while(q.length){ const n=q.shift(); start(n); finish(n);} speed=R._lastSpeed||1; muted=false; return; }
    cur.t+=dt*speed; const u=cur.t/cur.d, e=cur.e;
    if(cur.k==="move"){ const v=vis.get(e.id), path=[e.from].concat(e.path), n=path.length-1; const f=Math.min(n-0.0001,u*n), i=Math.floor(f), t=f-i;
      const a=path[i], b=path[i+1], za=cellZ(a[0],a[1]), zb=cellZ(b[0],b[1]);
      v.x=a[0]+(b[0]-a[0])*t; v.y=a[1]+(b[1]-a[1])*t; v.z=za+(zb-za)*t; v.jump=Math.abs(zb-za)>0?Math.sin(t*Math.PI)*5:Math.abs(Math.sin(t*Math.PI))*1.5;
      v.f=C.tacDirTo(a[0],a[1],b[0],b[1]); v.walk=(Math.floor(f*2)%4)+1; R.centerOn(v.x,v.y);
      if(cur.si!==i){ cur.si=i; snd("step"); if(lvl()){ const p=proj(a[0],a[1],za); emit(p.x,p.y,2,"#8a7f6e",0.3,0.15,2); } } }
    else if(cur.k==="atk"){ const v=vis.get(e.id), tv=vis.get(e.target);
      v.f=e.f; const tt=cur.t;
      const dx=Math.sign(tv.x-v.x), dy=Math.sign(tv.y-v.y);
      const lunge=e.kind==="melee"? Math.sin(Math.min(1,tt/150)*Math.PI)*0.35 : 0; v.ox=(dx-dy)*16*lunge*0.6; v.oy=(dx+dy)*8*lunge*0.6;
      const hitT=e.kind==="melee"?120:150; v.pp=tt<hitT?3:4; v.pt=90;
      if(!cur.sw){ cur.sw=1; snd(e.kind==="melee"?"swing":(e.kind==="magic"?"cast_fisico":"arrow")); }
      if(e.kind!=="melee" && tt<140){ const p0=proj(v.x,v.y,v.z), p1=proj(tv.x,tv.y,tv.z), k2=tt/140; cur.px=p0.x+(p1.x-p0.x)*k2; cur.py=p0.y+(p1.y-p0.y)*k2-10; cur.proj=1; } else cur.proj=0;
      if(!cur.done && tt>=hitT){ cur.done=1; impact(e,tv); } }
    else if(cur.k==="ko"){ const v=vis.get(e.id); if(!cur.done){ cur.done=1; snd("ko"); hap(60); const p=proj(v.x,v.y,v.z); emit(p.x,p.y-4,6,"#8a7f6e",0.6,0.2,2); emit(p.x,p.y-6,5,"#e9dcc2",0.7,0.4,0); }
      v.rot=Math.min(1,u*2.6); v.alpha=u<0.5?1:Math.max(0,1-(u-0.5)/0.5); v.oy=Math.min(3,u*6); }
    else if(cur.k==="cast"){ const v=vis.get(e.id); if(v){ v.f=e.f==null?v.f:e.f; v.oy=-Math.sin(Math.min(1,u)*Math.PI)*2.5; v.pp=6; v.pt=90; }
      if(!cur.done){ cur.done=1; startCast(e); }
      const tv0=vis.get(e.id); if(e.rk!=="se"&&e.rk!=="mischia"&&e.rk!=="dir"&&tv0&&cur.t<190){ const p0=proj(tv0.x,tv0.y,tv0.z), cz=cellZ(e.x,e.y), p1=proj(e.x,e.y,cz), k2=Math.min(1,cur.t/190); cur.px=p0.x+(p1.x-p0.x)*k2; cur.py=p0.y+(p1.y-p0.y)*k2-10; cur.proj=1; } else cur.proj=0;
      if(castFx) castFx.a=Math.max(0,Math.min(1,(cur.t-120)/120))*(1-Math.max(0,(u-0.7)/0.3)); }
    else if(cur.k==="dmg"){ if(!cur.done){ cur.done=1; impactDmg(e); } }
    else if(cur.k==="dot"||cur.k==="heal"){ if(!cur.done){ cur.done=1; const tv=vis.get(e.target||e.id); if(tv){ tv.hp=e.hp; const p=proj(tv.x,tv.y,tv.z);
        if(cur.k==="heal"){ addFloat("+"+e.amt,p.x,p.y-24,"#8fe8a0",1); healFx(p.x,p.y); snd("heal"); }
        else { tv.flash=0.6; tv.pp=5; tv.pt=240; const col={fuoco:"#ff9a3c",veleno:"#9be84a",gas:"#c8d84a",lava:"#ff7a2a",trappola:"#ffb0a0",caduta:"#e8d8b0"}[e.src]||"#f3ead4"; addFloat("-"+e.dmg,p.x,p.y-24,col,1); emit(p.x,p.y-8,5,col,0.9,0.5,e.src==="fuoco"||e.src==="lava"?1:0); snd("hit"); } } } }
    else if(cur.k==="jump"){ const v=vis.get(e.id); if(v){ const a=e.from, b=e.to; const k2=Math.min(1,u);
        if(!cur.done){ cur.done=1; snd(e.t==="tp"?"tp":"swing"); if(e.t==="tp"){ const p=proj(a[0],a[1],cellZ(a[0],a[1])); emit(p.x,p.y-10,8,"#a17ac0",0.9,0.4,8); addLight(p.x,p.y-10,40,"violet",300); } }
        if(e.t==="tp"){ v.alpha=k2<0.5?1-k2*2:(k2-0.5)*2; v.x=k2<0.5?a[0]:b[0]; v.y=k2<0.5?a[1]:b[1]; v.z=cellZ(v.x,v.y); }
        else { v.x=a[0]+(b[0]-a[0])*k2; v.y=a[1]+(b[1]-a[1])*k2; v.z=cellZ(a[0],a[1])+(cellZ(b[0],b[1])-cellZ(a[0],a[1]))*k2; v.jump=e.t==="leap"?Math.sin(k2*Math.PI)*10:Math.sin(k2*Math.PI)*2; }
        R.centerOn(v.x,v.y); } }
    else if(cur.k==="terr"){ if(!cur.done){ cur.done=1; R.rebuildTile(e.x,e.y); const p=proj(e.x,e.y,cellZ(e.x,e.y)); emit(p.x,p.y,10,e.fx==="fire"?"#ff9a3c":e.fx==="ice"?"#cfeeff":e.ch==="w"?"#6fb8c8":"#d8c8a0",1,0.7,e.fx==="fire"?1:e.fx==="ice"?3:0); if(e.fx==="fire"){ snd("cast_fiamma"); addLight(p.x,p.y-6,56,"amber",400); } else if(e.fx==="ice") snd("cast_gelo"); } }
    else if(cur.k==="life"){ const v=vis.get(e.id); const u2=st.units.find(x=>x.id===e.id);
      if(!v&&u2){ R.syncUnit(u2); } const vv=vis.get(e.id); if(vv){ if(e.t==="gone"||e.t==="flee") vv.alpha=0; else { if(!cur.done){ cur.done=1; if(e.t==="summon"){ vv.x=e.x; vv.y=e.y; vv.z=cellZ(e.x,e.y); vv.hp=u2?u2.hp:1; vv.gh=vv.hp; } if(e.t==="revive"&&e.hp!=null){ vv.hp=e.hp; vv.gh=e.hp; } vv.rot=0; const p=proj(vv.x,vv.y,vv.z); emit(p.x,p.y-8,e.t==="revive"?12:10,e.t==="revive"?"#fff3b0":"#a070e8",1,0.9,e.t==="revive"?5:8); if(e.t==="revive"){ healFx(p.x,p.y); snd("revive"); } else { addFx("ring",p.x,p.y-2,460,"#57416f","#a17ac0",14,3); addLight(p.x,p.y-8,50,"violet",420); snd("summon"); } }
        vv.alpha=Math.min(1,u); } } }
    else if(cur.k==="note"){ if(!cur.done){ cur.done=1; noteFx(e); } }
    else if(cur.k==="turn"){ const a=st.units.find(x=>x.id===e.id); if(a){ R.centerOn(vis.get(a.id).x,vis.get(a.id).y); if(!cur.done){ cur.done=1; if(a.ally) snd("turn"); } } }
    if(cur.t>=cur.d){ finish(cur); cur=null; }
  }
  const NOTE_COL={buff:"#9bd0ff",react:"#ffd36a",fail:"#d8c8e8",skip:"#b8c8e8",trap:"#ffb0a0",trapset:"#e8d8a0",standup:"#e8d8b0"};
  function noteFx(e){
    const v=vis.get(e.id||e.target); let p=v?proj(v.x,v.y,v.z):(e.x!=null?proj(e.x,e.y,cellZ(e.x,e.y)):null); if(!p) return;
    if(e.t==="status"){ if(!e.on) return; addFloat((e.name||e.st).slice(0,10),p.x,p.y-30,TAC_STATUS_COL[e.st]||"#e8d8b0",1); emit(p.x,p.y-10,6,TAC_STATUS_COL[e.st]||"#e8d8b0",0.8,0.5,e.st==="congelamento"?3:e.st==="paralisi"?5:e.st==="veleno"?6:0); snd("debuff"); }
    else if(e.t==="buff"){ addFloat((e.name||"BUFF").slice(0,10),p.x,p.y-30,"#9bd0ff",1); emit(p.x,p.y-10,e.kind==="shield"?10:6,e.kind==="shield"?"#bfe6ff":"#ffd36a",0.9,0.8,5); addFx("ring",p.x,p.y-2,480,e.kind==="shield"?"#8debff":"#ffd36a","#fff",3,14); addLight(p.x,p.y-10,46,e.kind==="shield"?"cold":"amber",420,0.8); snd("buff"); }
    else if(e.t==="react"){ addFloat((e.name||"REAZIONE").slice(0,11),p.x,p.y-32,"#ffd36a",1); snd("swing"); if(e.dmg!=null&&e.target){ const tv=vis.get(e.target); if(tv){ tv.hp=e.hp; tv.flash=1; tv.pp=5; tv.pt=240; const q2=proj(tv.x,tv.y,tv.z); addFloat("-"+e.dmg,q2.x,q2.y-22,"#f3ead4",1); emit(q2.x,q2.y-10,6,"#ffe2a8",1,0.5,0); addFx("slash",q2.x,q2.y-8,260,"#e9c18a","#ffffff",11,0,-0.6); snd("hit"); } } }
    else if(e.t==="fail"){ addFloat("BLOCCATO",p.x,p.y-28,"#d8c8e8",1); snd("miss"); }
    else if(e.t==="skip"){ addFloat("FERMO",p.x,p.y-28,"#b8e0ff",1); emit(p.x,p.y-10,8,"#cfeeff",0.7,0.3,3); }
    else if(e.t==="standup"){ addFloat("SI RIALZA",p.x,p.y-28,"#e8d8b0",1); emit(p.x,p.y-2,4,"#8a7f6e",0.5,0.2,2); }
    else if(e.t==="trap"){ addFloat("TRAPPOLA",p.x,p.y-28,"#ffb0a0",1); kickN(2,100); emit(p.x,p.y-4,10,"#ff8a6a",1.2,0.8,0); addFx("ring",p.x,p.y-2,300,"#ff5a3c","#ffd36a",2,14); snd("trap"); hap(30); }
    else if(e.t==="trapset"){ addFloat("TESA",p.x,p.y-12,"#e8d8a0",1); snd("ui"); }
    else if(e.t==="boom"){ emit(p.x,p.y-6,24,"#ffd36a",1.8,0.9,0); emit(p.x,p.y-6,12,"#ff7a2a",1.4,0.5,1); emit(p.x,p.y-6,5,"#3a2a28",0.7,0.4,2); addFx("ring",p.x,p.y-2,420,"#ff7a2a","#ffd36a",3,22); addLight(p.x,p.y-8,84,"amber",420); kickN(3,160); snd("boom"); hap(50); castFx={cells:[[e.x,e.y]],hostile:true,a:1,col:"#ff9a3c",set:new Set([e.x+","+e.y])}; }
  }
  const ELEM_COL={fisico:["#f3ead4","#ffe2a8"],fiamma:["#ff7a2a","#ffd36a"],gelo:["#8fd8ff","#e6f6ff"],fulmine:["#ffe85a","#ffffff"],marea:["#4aa8d8","#bfe6ff"],radice:["#6fb04a","#c0e88a"],morte:["#9a7ad0","#d8c8f0"],luce:["#fff3b0","#ffffff"],ombra:["#8a5bd0","#c8a8f0"]};
  function startCast(e){
    const v=vis.get(e.id), col=(ELEM_COL[e.elem]||ELEM_COL.fisico);
    if(v){ const p=proj(v.x,v.y,v.z); if(e.name) addFloat(e.name.slice(0,12),p.x,p.y-34,e.hostile===false?"#9be8a8":"#ffd36a",1); emit(p.x,p.y-12,6,col[0],0.7,0.9,5); addLight(p.x,p.y-14,40,e.elem==="gelo"?"cold":e.elem==="fiamma"?"amber":e.elem==="ombra"||e.elem==="morte"?"violet":e.elem==="radice"?"green":"white",340,0.8); }
    snd(e.hostile===false?"cast_luce":"cast_"+(e.elem||"fisico"));
    castFx={cells:e.cells||[],hostile:e.hostile!==false,a:0,col:col[0],elem:e.elem}; castFx.set=new Set(castFx.cells.map(c=>c[0]+","+c[1]));
    (e.cells||[]).forEach(c=>{ if(Math.random()<0.7){ const q2=proj(c[0],c[1],cellZ(c[0],c[1])); emit(q2.x,q2.y-3,e.elem==="fiamma"||e.elem==="fulmine"?3:2,col[Math.random()<0.5?0:1],0.9,e.elem==="gelo"?-0.1:0.7,e.elem==="fiamma"?1:e.elem==="gelo"?3:e.elem==="marea"?6:0); } });
  }
  function impactDmg(e){
    const tv=vis.get(e.target); if(!tv) return; const p=proj(tv.x,tv.y,tv.z);
    if(e.hit){ tv.hp=e.hp!=null?e.hp:Math.max(0,tv.hp-e.dmg); tv.flash=1; tv.pp=5; tv.pt=260;
      elemFx(e.elem||"fisico",p.x,p.y,e.crit);
      if(e.crit){ emit(p.x,p.y-10,10,"#ff5a3c",1.8,0.6,0); emit(p.x,p.y-12,2,"#ffffff",0.4,0.2,5); }
      addFloat((e.crit?"":"-")+e.dmg+(e.crit?"!":""),p.x,p.y-24,e.crit?"#ff7a4a":(e.aff>1?"#ffd36a":e.aff<1&&e.aff!=null?"#a8b0c8":"#f3ead4"),e.crit?2:1,e.crit);
      if(e.sh) addFloat("-"+e.sh,p.x+8,p.y-14,"#9bd0ff",1);
      if(e.crit){ kickN(4,140); hap(40); } else { kickN(1.5,80); hap(14); }
      snd(e.crit?"crit":"hit"); }
    else { addFloat(e.dodged?"SCHIVA":"MISS",p.x,p.y-22,"#b8b2a4",1); snd("miss"); }
  }
  function start(a){ const e=a.e; if(a.k==="snap"){ const v=vis.get(e.id); v.x=e.to[0];v.y=e.to[1];v.z=cellZ(e.to[0],e.to[1]); } if(a.k==="turn") R.centerOn(vis.get(e.id).x,vis.get(e.id).y); if(a.k==="banner"){ bannerT=e.r; bannerAge=0; snd(e.r==="victory"?"victory":"defeat"); } }
  function finish(a){ const e=a.e;
    if(a.k==="cast"){ const v=vis.get(e.id); if(v){ v.oy=0; v.pp=0; } if(!a.done){ a.done=1; startCast(e); } castFx=null; }
    if(a.k==="dmg"&&!a.done){ a.done=1; impactDmg(e); }
    if((a.k==="dot"||a.k==="heal")&&!a.done){ a.done=1; const tv=vis.get(e.target||e.id); if(tv) tv.hp=e.hp; }
    if(a.k==="jump"){ const v=vis.get(e.id); if(v){ v.x=e.to[0]; v.y=e.to[1]; v.z=cellZ(e.to[0],e.to[1]); v.jump=0; v.alpha=1; } }
    if(a.k==="terr"&&!a.done){ a.done=1; R.rebuildTile(e.x,e.y); }
    if(a.k==="life"){ const u2=st.units.find(x=>x.id===e.id); if(!vis.get(e.id)&&u2) R.syncUnit(u2); const vv=vis.get(e.id); if(vv){ vv.alpha=(e.t==="gone"||e.t==="flee")?0:1; vv.rot=0; if(e.t==="summon"){ vv.x=e.x; vv.y=e.y; vv.z=cellZ(e.x,e.y); } if(e.t==="revive"&&e.hp!=null) vv.hp=e.hp; } }
    if(a.k==="note"&&!a.done){ a.done=1; noteFx(e); }
    if(a.k==="sync"){ st.units.forEach(u=>{ let v=vis.get(u.id); if(!v){ R.syncUnit(u); v=vis.get(u.id); } v.hp=u.hp; v.x=u.x; v.y=u.y; v.z=cellZ(u.x,u.y); v.f=u.f; v.ox=0; v.oy=0; v.jump=0; v.walk=0; v.pp=0; v.pt=0; v.rot=0; v.alpha=u.alive?1:0; if(v.gh<v.hp) v.gh=v.hp; }); if(map) for(const k in (st.tov||{})){ const pp=k.split(",").map(Number); if(tiles[pp[1]*map.w+pp[0]]!==tileAt(pp[0],pp[1])) tiles[pp[1]*map.w+pp[0]]=tileAt(pp[0],pp[1]); } collectLights(); castFx=null; }
    if(a.k==="move"){ const v=vis.get(e.id), l=e.path[e.path.length-1]; v.x=l[0];v.y=l[1];v.z=cellZ(l[0],l[1]);v.jump=0;v.walk=0;v.f=e.f; }
    if(a.k==="atk"){ const v=vis.get(e.id); v.ox=0;v.oy=0; v.pp=0; if(!a.done){ a.done=1; impact(e,vis.get(e.target)); } }
    if(a.k==="ko"){ const v=vis.get(e.id); v.alpha=0; v.rot=0; if(!a.done){ a.done=1; snd("ko"); } }
    if(a.k==="face"){ const v=vis.get(e.id); v.f=e.f; }
    if(a.k==="banner"){ bannerT=e.r; if(speed===0||muted){ bannerAge=Math.max(bannerAge,900); } }
  }
  function impact(e,tv){
    const p=proj(tv.x,tv.y,tv.z), av=vis.get(e.id);
    if(e.hit){ tv.hp=Math.max(0,tv.hp-e.dmg); tv.flash=1; tv.pp=5; tv.pt=260;
      let ang=0; if(av){ const ap=proj(av.x,av.y,av.z); ang=Math.atan2((p.y-ap.y)*2,p.x-ap.x); }
      if(e.kind==="melee"){ addFx("slash",p.x,p.y-9,e.crit?320:240,e.crit?"#ff7a4a":"#e9c18a","#ffffff",e.crit?15:11,0,ang); if(e.crit) addFx("slash",p.x,p.y-9,320,"#ff5a3c","#fff3d0",12,0,ang+2.2); }
      if(e.elem&&e.elem!=="fisico") elemFx(e.elem,p.x,p.y,e.crit); else { emit(p.x,p.y-10,e.crit?16:8,e.crit?"#ff5a3c":"#ffe2a8",e.crit?1.8:1.1,0.6,0); addFx("ring",p.x,p.y-8,260,"#e9c18a","#ffffff",1,e.crit?13:8); addLight(p.x,p.y-9,e.crit?54:34,"amber",e.crit?260:160,0.8); }
      addFloat((e.crit?"":"-")+e.dmg+(e.crit?"!":""),p.x,p.y-24,e.crit?"#ff7a4a":"#f3ead4",e.crit?2:1,e.crit);
      if(e.crit){ kickN(4,140); hap(40); } else { kickN(1.5,80); hap(14); }
      snd(e.crit?"crit":"hit"); }
    else { addFloat("MISS",p.x,p.y-22,"#b8b2a4",1); tv.ox=0; snd("miss"); }
  }

  /* ---------- disegno ---------- */
  const SPR=()=>window.MRTAC_SPR;
  const tintC=new WeakMap();
  function tinted(cv,col){ let m=tintC.get(cv); if(!m){ m={}; tintC.set(cv,m); } let t=m[col]; if(t) return t; t=document.createElement("canvas"); t.width=cv.width; t.height=cv.height; const x=t.getContext("2d"); x.drawImage(cv,0,0); x.globalCompositeOperation="source-atop"; x.fillStyle=col; x.fillRect(0,0,t.width,t.height); m[col]=t; return t; }
  const AURA={bruciatura:["#ff9a3c",1],veleno:["#9be84a",6],congelamento:["#bfe6ff",3],paralisi:["#ffe85a",5],sanguinamento:["#e0463c",6],marchio:["#ff7a5c",5],benedizione:["#fff3b0",5],rigenerazione:["#9be8a8",4],velocizzato:["#8fe8f0",5],silenzio:["#c8b0e8",2],paura:["#b090d8",8]};
  const PIPC={bruciatura:"#ff9a3c",veleno:"#9be84a",sanguinamento:"#e0463c",congelamento:"#bfe6ff",paralisi:"#ffe85a",cecita:"#c8c8d8",silenzio:"#c8b0e8",paura:"#b090d8",prono:"#e8d8b0",rallentato:"#8ab0e0",debolezza:"#c8a890",fragilita:"#e8a0a0",immobile:"#d8b878",marchio:"#ff7a5c",provocato:"#ffb04a",rigenerazione:"#9be8a8",benedizione:"#fff3b0",velocizzato:"#8fe8f0",accelerato:"#8fe8f0"};
  function drawCrystal(sx,sy,now,u){ const b=Math.round(Math.sin(now/260)*1.2); const y=sy-2+b;
    g.globalAlpha=0.5; g.fillStyle="#000"; g.fillRect(sx-5,sy,10,2); g.globalAlpha=1;
    g.fillStyle="#0b0706"; g.fillRect(sx-4,y-13,8,14); g.fillRect(sx-3,y-15,6,2); g.fillRect(sx-2,y-16,4,1);
    g.fillStyle="#4a8fd8"; g.fillRect(sx-3,y-12,6,12); g.fillRect(sx-2,y-14,4,2); g.fillStyle="#9bd0ff"; g.fillRect(sx-2,y-12,2,9); g.fillStyle="#e6f6ff"; g.fillRect(sx-2,y-11,1,4);
    g.fillStyle="#2a5a9a"; g.fillRect(sx+1,y-10,2,9);
    const left=u.koWin>0?u.koWin:0; g.fillStyle="#0b0706"; g.fillRect(sx-5,y-21,10,5); g.fillStyle="#ffd36a"; for(let i=0;i<left;i++) g.fillRect(sx-4+i*3,y-20,2,3);
  }

  const PK={guerriero:1,mago:1,ladro:.95,chierico:1,ranger:1,barbaro:1.08,goblin:.72,scheletro:.98,orco:1.2,negromante:1};
  const HK={Fighter:"guerriero",Paladin:"guerriero",Barbarian:"barbaro",Wizard:"mago",Sorcerer:"mago",Warlock:"mago",Rogue:"ladro",Bard:"ladro",Cleric:"chierico",Druid:"chierico",Monk:"chierico",Ranger:"ranger"};
  const EK={goblin:"goblin",skeleton:"scheletro",orc:"orco",troll:"orco",gnoll:"orco",lich:"negromante"};
  function paintedSlug(u){ const A=window.MRTAC_ART; return A?A.slugOf(u):null; }
  const pScale=(ps,u)=>0.162*(window.MRTAC_ART.d(ps)/(window.MRTAC_ART.k[ps]||1))*(u.boss?1.25:u.elite?1.08:1);
  const paintedH=(ps,u)=>Math.round(34*window.MRTAC_ART.d(ps)*(u.boss?1.25:u.elite?1.08:1))+6;
  const FWV=[[1,-0.5],[1,0.5],[-1,0.5],[-1,-0.5]];
  function drawFacing(u,v,sx,sy,rx,ry){ if(!u.alive||v.alpha<0.2) return; const k=FWV[((v.f+rot)%4+4)%4]; const cx=sx+k[0]*(rx+2.6), cy=sy+1.2+k[1]*(ry+0.6)*2.2; const ax=k[0], ay=k[1]*1.1;
    g.globalAlpha=v.alpha*0.95; g.fillStyle=(marker===u.id)?"#ffd36a":(u.ally?"#bfe0ff":"#ffc2b0"); g.strokeStyle="#0b0706"; g.lineWidth=0.7;
    g.beginPath(); g.moveTo(cx+ax*4.2,cy+ay*4.2); g.lineTo(cx-ax*0.6-ay*3,cy-ay*0.6+ax*1.8); g.lineTo(cx-ax*0.6+ay*3,cy-ay*0.6-ax*1.8); g.closePath(); g.fill(); g.stroke(); g.globalAlpha=v.alpha; }
  function drawPaintedBase(u,v,sx,sy,ps,now){
    const k=window.MRTAC_ART.d(ps)*(u.boss?1.25:u.elite?1.08:1), rx=9*Math.max(.7,k), ry=3.3*Math.max(.7,k);
    g.globalAlpha=v.alpha*0.5; g.fillStyle="#000"; g.beginPath(); g.ellipse(sx,sy+1,rx,ry,0,0,6.2832); g.fill();
    g.globalAlpha=v.alpha*0.9; g.lineWidth=0.9; g.strokeStyle=u.ally?"#5aa8f0":"#e8583c"; g.beginPath(); g.ellipse(sx,sy+1.2,rx+1.4,ry+0.6,0,0,6.2832); g.stroke();
    if(u.elite||u.boss){ g.strokeStyle="#ffd24c"; g.lineWidth=0.7; g.beginPath(); g.ellipse(sx,sy+1.2,rx+3,ry+1.5,0,0,6.2832); g.stroke(); }
    if(marker===u.id){ const pu=(Math.sin(now/260)+1)/2; g.globalAlpha=v.alpha*(0.6+0.4*pu); g.strokeStyle="#ffd36a"; g.lineWidth=1.3; g.beginPath(); g.ellipse(sx,sy+1.2,rx+4+pu*1.5,ry+2+pu*0.7,0,0,6.2832); g.stroke(); }
    drawFacing(u,v,sx,sy,rx,ry);
    g.globalAlpha=v.alpha; }
  function drawPainted(u,v,now,ps,sx,sy,flip,back){
    const A=window.MRTAC_ART, dead=!u.alive||v.rot>0;
    const im=A.get(ps+"_"+(dead?"ko":v.pp>0?"atk":back?"back":"idle"))||A.get(ps+"_idle"); if(!im) return; const noPose=!A.get(ps+"_ko");
    const sc=pScale(ps,u), w=im.width*sc, h=im.height*sc, fy=255/264*h;
    const bob=(v.walk>0&&!reduced)?-Math.abs(Math.sin(now/105))*1.5:0, br=(!v.walk&&!v.pp&&u.alive&&!reduced)?1+0.012*Math.sin(now/520+v.ph):1;
    const flash=v.flash>0, base=flash?SPR().flash(im):im;
    g.imageSmoothingEnabled=true; g.imageSmoothingQuality="high"; g.globalAlpha=v.alpha;
    g.save(); g.translate(sx,sy+3+bob); if(flip) g.scale(-1,1); if(noPose&&dead){ g.rotate(1.45); g.globalAlpha=v.alpha*0.85; } else if(noPose&&v.pp>0){ g.translate(Math.sin(v.pp*3)*5,-2); } g.scale(1,br); g.drawImage(base,-w/2,-fy,w,h);
    if(!flash&&u.alive&&u.status){ const ch=u.status.congelamento, pa=u.status.paralisi&&(((now/90)|0)&3)===0, col=ch?"#bfe6ff":pa?"#ffe85a":null; if(col){ g.globalAlpha=(ch?0.28:0.35)*v.alpha; g.drawImage(tinted(im,col),-w/2,-fy,w,h); } }
    g.restore(); g.globalAlpha=1; g.imageSmoothingEnabled=false; }
  function drawUnit(u,v,now){
    const p0=proj(v.x,v.y,v.z); if(!u.alive&&u.crystal&&!u.gone&&v.alpha<=0.01){ drawCrystal(Math.round(W/2+p0.x-Math.round(cam.x)),Math.round(H/2+p0.y-Math.round(cam.y)),now,u); return; }
    let pose=0; if(v.pp>0) pose=v.pp; else if(v.walk>0) pose=[1,0,2,0][(v.walk-1)&3];
    const ps=paintedSlug(u), sprite=ps?null:SPR().get(u,(v.f+rot)%4,pose), p=proj(v.x,v.y,v.z);
    const sx=Math.round(W/2+p.x-Math.round(cam.x)+v.ox), sy=Math.round(H/2+p.y-Math.round(cam.y)+v.oy-v.jump);
    /* ombra a terra + anello squadra */
    if(ps) drawPaintedBase(u,v,sx,sy,ps,now); else {
    g.globalAlpha=v.alpha*0.5; g.fillStyle="#000"; g.fillRect(sx-7,sy-1,14,3); g.fillRect(sx-5,sy-2,10,1); g.fillRect(sx-5,sy+2,10,1);
    g.globalAlpha=v.alpha; g.fillStyle=u.ally?"#5aa0e8":"#e0553c"; g.fillRect(sx-6,sy+3,12,1); drawFacing(u,v,sx,sy,6,2);
    if(marker===u.id){ const pu=(Math.sin(now/260)+1)/2; g.fillStyle="#ffd36a"; g.globalAlpha=v.alpha*(0.55+0.4*pu); g.fillRect(sx-8,sy,1,1);g.fillRect(sx+7,sy,1,1); g.fillRect(sx-7,sy+3,14,1); g.fillRect(sx-6,sy-2,12,1); g.fillRect(sx-9+((pu*2)|0),sy+1,1,1); g.fillRect(sx+8-((pu*2)|0),sy+1,1,1); g.globalAlpha=v.alpha; } }
    const vf0=(v.f+rot)%4, flip=(vf0===2||vf0===3);
    const w=ps?32:sprite.width,h=ps?paintedH(ps,u):sprite.height, dx=sx-(w>>1), dy=sy-h+4;
    g.globalAlpha=v.alpha;
    const base=ps?null:(v.flash>0?SPR().flash(sprite):sprite);
    const stChill=u.status&&u.status.congelamento, stPara=u.status&&u.status.paralisi;
    if(ps){ drawPainted(u,v,now,ps,sx,sy,flip,vf0===0||vf0===3); }
    else if(v.rot>0){ g.save(); g.translate(sx,sy+1); g.rotate((flip?-1:1)*v.rot*1.45); if(flip) g.scale(-1,1); g.drawImage(base,-(w>>1),-h+3); g.restore(); }
    else {
      const idle=!v.pp&&!v.walk&&!v.jump&&!v.ox&&!v.oy&&u.alive&&!reduced&&((((now/(560+v.ph%180))|0)+(v.ph&1))&1)===1, by=idle?1:0;  /* respiro: il busto sale di 1px */
      if(flip){ g.save(); g.translate(dx+w,dy); g.scale(-1,1); if(by){ g.drawImage(base,0,0,w,19,0,-1,w,19); g.drawImage(base,0,19,w,h-19,0,19,w,h-19); } else g.drawImage(base,0,0); g.restore(); }
      else if(by){ g.drawImage(base,0,0,w,19,dx,dy-1,w,19); g.drawImage(base,0,19,w,h-19,dx,dy+19,w,h-19); }
      else g.drawImage(base,dx,dy);
      if(stChill&&v.flash<=0){ g.globalAlpha=0.28*v.alpha; g.drawImage(tinted(sprite,"#bfe6ff"),dx,dy); g.globalAlpha=v.alpha; }
      else if(stPara&&v.flash<=0&&(((now/90)|0)&3)===0){ g.globalAlpha=0.35*v.alpha; g.drawImage(tinted(sprite,"#ffe85a"),dx,dy); g.globalAlpha=v.alpha; }
    }
    g.globalAlpha=1;
    /* barra PF con scia */
    if(v.alpha>0.2){ const bw=14,bx=sx-7,by2=sy-h+1; g.fillStyle="#0b0706"; g.fillRect(bx-1,by2-1,bw+2,4);
      g.fillStyle="#3a1a14"; g.fillRect(bx,by2,bw,2); const f=Math.max(0,v.hp/u.maxHp), fg=Math.max(f,Math.max(0,v.gh/u.maxHp));
      if(fg>f){ g.fillStyle="#f0d8a0"; g.fillRect(bx,by2,Math.round(bw*fg),2); }
      g.fillStyle=f>0.5?"#7fd06a":f>0.25?"#e8b84a":"#e0553c"; g.fillRect(bx,by2,Math.round(bw*f),2); g.fillStyle="rgba(255,255,255,.28)"; g.fillRect(bx,by2,Math.round(bw*f),1); }
    if(v.alpha>0.2&&u.alive){ const keys=Object.keys(u.status||{}); let n=0; const by2=sy-h-3;
      for(const k of keys){ if(n>=6) break; const px0=sx-7+n*4; g.fillStyle="#0b0706"; g.fillRect(px0-1,by2-1,4,4); g.fillStyle=PIPC[k]||"#fff"; g.fillRect(px0,by2,2,2); n++; }
      if(u.shield>0&&n<6){ const px0=sx-7+n*4; g.fillStyle="#0b0706"; g.fillRect(px0-1,by2-1,4,4); g.fillStyle="#9bd0ff"; g.fillRect(px0,by2,2,2); n++; } }
    if(marker===u.id){ const bob=Math.round(Math.sin(now/200)*1.2); g.fillStyle="#0b0706"; const ay=sy-h-9+bob; g.fillRect(sx-3,ay-1,7,2); g.fillRect(sx-2,ay+1,5,1); g.fillRect(sx-1,ay+2,3,1); g.fillRect(sx,ay+3,1,1); g.fillStyle="#ffd36a"; g.fillRect(sx-2,ay,5,1); g.fillRect(sx-1,ay+1,3,1); g.fillRect(sx,ay+2,1,1); }
  }
  /* luci */
  const LIGHTS={}; function mkLight(rgb){ const c=document.createElement("canvas"); c.width=c.height=64; const x=c.getContext("2d"), gr=x.createRadialGradient(32,32,0,32,32,32); gr.addColorStop(0,"rgba("+rgb+",.62)"); gr.addColorStop(0.35,"rgba("+rgb+",.26)"); gr.addColorStop(0.7,"rgba("+rgb+",.07)"); gr.addColorStop(1,"rgba("+rgb+",0)"); x.fillStyle=gr; x.fillRect(0,0,64,64); return c; }
  const LRGB={amber:"255,160,66",cold:"110,185,255",violet:"168,100,255",green:"110,230,150",lava:"255,100,40",white:"255,244,210",red:"255,70,50",heal:"140,255,170"};
  function lightSpr(k){ return LIGHTS[k]||(LIGHTS[k]=mkLight(LRGB[k]||LRGB.white)); }
  const AMBC={cripta:"#a2a6c4",bosco:"#b0bd9c",fogne:"#a8ad88",miniere:"#bba68f",gelo:"#bcc9de",cimitero:"#9a92b8",fortezza:"#9d99b6",santuario:"#b4c9b2",ponte:"#cfb99a",trono:"#9786b4"};
  const FOGC={cripta:"150,170,220",bosco:"170,200,150",fogne:"170,190,110",miniere:"200,150,110",gelo:"230,240,255",cimitero:"170,160,210",fortezza:"150,150,190",santuario:"170,230,190",ponte:"230,200,160",trono:"190,150,230"};
  const AMBP={cripta:["#b8c0e8",0.012,0.006,0],bosco:["#e8f88a",0.01,-0.008,1],fogne:["#b8d060",0.004,-0.02,1],miniere:["#ff9a3c",0.012,-0.05,1],gelo:["#ffffff",-0.02,0.06,0],cimitero:["#c8c0d8",0.01,0.02,0],fortezza:["#ff7a4a",0.01,-0.04,1],santuario:["#9bffb8",0.004,-0.02,1],ponte:["#e0c090",0.08,0.004,0],trono:["#c8a0ff",0.006,-0.02,1]};
  let fogCv=null, fogBiome="", vigCv=null, vigKey="";
  function mkFog(){ const cw=96,ch=40, c=document.createElement("canvas"); c.width=cw; c.height=ch; const x=c.getContext("2d"), im=x.createImageData(cw,ch), rgb=(FOGC[biome]||FOGC.cripta).split(",").map(Number);
    const vn=(px,py)=>{ const ix=Math.floor(px),iy=Math.floor(py),fx=px-ix,fy=py-iy,h=(a,b)=>hsh(((a%12)+12)%12,((b%5)+5)%5,77), s=t=>t*t*(3-2*t); const a=h(ix,iy),b=h(ix+1,iy),c2=h(ix,iy+1),d=h(ix+1,iy+1); return (a+(b-a)*s(fx))*(1-s(fy))+(c2+(d-c2)*s(fx))*s(fy); };
    for(let j=0;j<ch;j++) for(let i=0;i<cw;i++){ const n=vn(i/8,j/8)*0.65+vn(i/4,j/4)*0.35, a=Math.max(0,n-0.5)*2; const q=Math.floor(a*3.2)/3.2, k=(j*cw+i)*4, bay=((i&1)+(j&1)*2); im.data[k]=rgb[0]; im.data[k+1]=rgb[1]; im.data[k+2]=rgb[2]; im.data[k+3]=Math.round(Math.min(1,q+((bay===0&&a>0.1)?0.08:0))*85); }
    x.putImageData(im,0,0); return c; }
  const BGC={cripta:"#1a1e3a",bosco:"#18280f",fogne:"#222812",miniere:"#341a08",gelo:"#183048",cimitero:"#231a3c",fortezza:"#241a3a",santuario:"#123022",ponte:"#34200e",trono:"#2e1248"};
  let bgCv=null, bgKey="";
  function mkBg(){ const c=document.createElement("canvas"); c.width=cv.width; c.height=cv.height; const x=c.getContext("2d"); x.scale(cv.width/W,cv.height/H); const gr=x.createRadialGradient(W/2,H*0.52,0,W/2,H*0.52,Math.max(W,H)*0.72); gr.addColorStop(0,BGC[biome]||"#14101a"); gr.addColorStop(1,"#070504"); x.fillStyle=gr; x.fillRect(0,0,W,H);
    const A=window.MRTAC_ART, im=A&&A.ok?A.get(biome==="cripta"?"tac_bg_cripta":"tac_bg_"+biome):null;
    if(im){ x.imageSmoothingEnabled=true; x.imageSmoothingQuality="high"; const k=Math.max(W/im.width,H/im.height); const w=im.width*k, h=im.height*k; x.globalAlpha=0.9; x.drawImage(im,(W-w)/2,(H-h)/2,w,h); x.globalAlpha=1; x.fillStyle="rgba(7,5,4,.35)"; x.fillRect(0,0,W,H); }
    return c; }
  function mkVig(){ const c=document.createElement("canvas"); c.width=W; c.height=H; const x=c.getContext("2d"), vg=x.createRadialGradient(W/2,H/2,Math.min(W,H)*0.42,W/2,H/2,Math.max(W,H)*0.78); vg.addColorStop(0,"rgba(0,0,0,0)"); vg.addColorStop(1,"rgba(7,5,4,.6)"); x.fillStyle=vg; x.fillRect(0,0,W,H); return c; }
  function collectLights(){ lights=[]; if(!map||!tiles) return; for(let y=0;y<map.h;y++) for(let x=0;x<map.w;x++){ const t=tiles[y*map.w+x]; if(t&&t.light){ const p=proj(x,y,map.cells[y][x].z); lights.push({x:p.x+t.light.dx,y:p.y+t.light.dy,k:t.light.k,r:t.light.r,fl:t.light.fl,ph:(x*7+y*13)%17}); } } }
  const shimmers=[];
  let frErr=0;
  function frame(now){
    try{ frame0(now); frErr=0; }
    catch(err){ frErr++; try{ console.error('[Mythrender] errore di disegno nella battaglia (ignorato)',err); }catch(_){}
      raf=0; if(!st) return;
      if(idleCb&&notify&&!animNeed()){ notify=false; const cb=idleCb; setTimeout(cb,0); }
      if(frErr<40) raf=requestAnimationFrame(frame); }
  }
  function frame0(now){
    raf=0; if(!st) return; now=performance.now(); if(last&&now-last<14){ raf=requestAnimationFrame(frame); return; } frames++; const dt=Math.min(50,now-(last||now)); last=now;
    stepAnim(dt); if(!st) return;
    cam.x+=(cam.tx-cam.x)*Math.min(1,dt/110); cam.y+=(cam.ty-cam.y)*Math.min(1,dt/110);
    if(Math.abs(cam.tx-cam.x)<0.3) cam.x=cam.tx; if(Math.abs(cam.ty-cam.y)<0.3) cam.y=cam.ty;
    for(const v of vis.values()){ if(v.flash>0) v.flash=Math.max(0,v.flash-dt/110); if(v.pt>0){ v.pt-=dt; if(v.pt<=0){ v.pp=0; } } if(v.gh>v.hp) v.gh=Math.max(v.hp,v.gh-Math.max(0.4,(v.gh-v.hp)*dt/240)); else if(v.gh<v.hp) v.gh=v.hp; }
    if(shakeT>0){ shakeT-=dt; if(shakeT<=0) shake=0; }
    for(let i=0;i<parts.n;i++){ if(!parts.on[i]) continue; const k=parts.kd[i]; parts.x[i]+=parts.vx[i]*dt/16; parts.y[i]+=parts.vy[i]*dt/16; parts.vy[i]+=GR[k]*dt/16; if(k===1||k===7) parts.vx[i]+=Math.sin(now/130+i)*0.012; parts.life[i]-=dt; if(parts.life[i]<=0) parts.on[i]=0; }
    for(const f of floats) if(f.on){ f.t+=dt; if(f.t>DUR.float) f.on=0; }
    for(const f of fxs) if(f.on){ f.t+=dt; if(f.t>=f.d) f.on=0; }
    for(const l of dls) if(l.on){ l.t+=dt; if(l.t>=l.d) l.on=0; }
    if(introT>=0){ introT+=dt; if(introT>(reduced?500:1500)) introT=-1; }
    if(bannerT) bannerAge+=dt;
    const amb_=ambientOn();
    if(amb_){ for(let i=0;i<amb.n;i++){ amb.x[i]+=amb.vx[i]*dt/16*3; amb.y[i]+=amb.vy[i]*dt/16*3; if(amb.x[i]<-4) amb.x[i]=W+3; else if(amb.x[i]>W+4) amb.x[i]=-3; if(amb.y[i]<-4) amb.y[i]=H+3; else if(amb.y[i]>H+4) amb.y[i]=-3; }
      auraT+=dt; if(auraT>=240){ auraT=0; st.units.forEach(u=>{ if(!u.alive||!u.status) return; const v=vis.get(u.id); if(!v||v.alpha<0.3) return; for(const k in u.status){ const a=AURA[k]; if(a){ const p=proj(v.x,v.y,v.z); emit(p.x,p.y-12,1,a[0],0.25,0.35,a[1]); } } }); } }
    const t0=performance.now(); draw(now); drawOv(); const ms=performance.now()-t0; drawEma=drawEma*0.92+ms*0.08;
    if(fxLevel==="full"&&autoOk&&drawEma>11){ if(++lowT>60){ autoOk=false; if(opt.onDegrade) try{ opt.onDegrade(); }catch(e){} } } else lowT=Math.max(0,lowT-1);
    const an=animNeed();
    if(!an&&idleCb&&notify){ notify=false; const cb=idleCb; setTimeout(cb,0); }
    if(an) raf=requestAnimationFrame(frame);
    else if(amb_&&!document.hidden){ last=now; tmr=setTimeout(()=>{ tmr=0; if(!raf&&st) raf=requestAnimationFrame(frame); },70); }
    else last=0;
  }
  function animNeed(){
    if(cur||q.length||shakeT>0||introT>=0) return true;
    if(Math.abs(cam.tx-cam.x)>0.01||Math.abs(cam.ty-cam.y)>0.01) return true;
    for(let i=0;i<parts.n;i++) if(parts.on[i]) return true;
    for(const f of floats) if(f.on) return true;
    for(const f of fxs) if(f.on) return true;
    for(const l of dls) if(l.on) return true;
    for(const v of vis.values()) if(v.flash>0||v.gh>v.hp||v.pt>0) return true;
    if(bannerT&&bannerAge<1600) return true;
    return false;
  }
  function ambientOn(){ return lvl()&&!reduced&&!document.hidden&&cv.isConnected!==false&&!!st; }
  function wake(){ if(tmr){ clearTimeout(tmr); tmr=0; } if(!raf && cv.isConnected!==false && st){ raf=requestAnimationFrame(frame);} }
  R.wake=wake; R.redraw=function(){ if(st&&map){ draw(0); drawOv(); } };
  const onVis=()=>{ if(!document.hidden) wake(); };
  document.addEventListener("visibilitychange",onVis);
  R.setFx=function(l){ fxLevel=l==="low"?"low":"full"; if(l==="full") { autoOk=true; lowT=0; drawEma=0; } wake(); };
  R.intro=function(label,sub){ introLabel=label||"Battaglia"; introSub=sub||""; introT=0; wake(); };
  R.fxState=function(){ return {lvl:lvl(),ema:drawEma,amb:ambientOn(),reduced}; };
  const order=[];
  function plotLine(x0,y0,x1,y1,col,w){ g.fillStyle=col; const n=Math.max(Math.abs(x1-x0),Math.abs(y1-y0))|0; for(let i=0;i<=n;i++){ const t=n?i/n:0; g.fillRect(Math.round(x0+(x1-x0)*t),Math.round(y0+(y1-y0)*t),w,w); } }

  const HLC={8:["rgba(255,210,70,.26)","#ffd860"],9:["rgba(90,255,150,.30)","#7dffb0"],10:["rgba(120,150,255,.26)","#a8c0ff"],1:["rgba(70,170,255,.30)","#8fd0ff"],2:["rgba(255,184,70,.10)","#ffc860"],3:["rgba(255,70,50,.38)","#ff7a5c"],4:["rgba(255,60,40,.26)","#ff5a3c"],5:["rgba(160,30,40,.34)","#c84b4b"],6:["rgba(255,255,255,.16)","#ffffff"],7:["rgba(90,220,140,.24)","#8fe8b0"]};
  const HLD={1:[],2:[2.4,1.6],3:[],4:[1.2,1.2],5:[3,1.4],7:[1.6,1.6],8:[],9:[1,1.6],10:[3,1.2]};
  function drawHL(k,tx,y){ const A=window.MRTAC_ART; if(!(A&&A.ok)){ g.drawImage(HLS[k],tx,y); return; } const c=HLC[k]||HLC[6];
    g.beginPath(); g.moveTo(tx+16,y+0.7); g.lineTo(tx+31.3,y+8); g.lineTo(tx+16,y+15.3); g.lineTo(tx+0.7,y+8); g.closePath(); g.fillStyle=c[0]; g.fill();
    g.lineWidth=(k===3||k===4||k===6)?1.1:0.8; g.strokeStyle=c[1]; g.setLineDash(HLD[k]||[]); g.stroke(); g.setLineDash([]);
    if(k===3||k===4){ g.beginPath(); g.moveTo(tx+12,y+6); g.lineTo(tx+20,y+10); g.moveTo(tx+20,y+6); g.lineTo(tx+12,y+10); g.lineWidth=0.9; g.stroke(); } }
  function drawFx(ox,oy){
    for(const f of fxs){ if(!f.on) continue; const k=f.t/f.d, X=ox+f.x, Y=oy+f.y; g.globalAlpha=Math.max(0,Math.min(1,(1-k)*1.2));
      if(f.k==="ring"){ const r=f.a+(f.b-f.a)*(1-(1-k)*(1-k)), n=Math.max(12,Math.round(Math.abs(r)*2.4)); g.fillStyle=f.col; for(let i=0;i<n;i++){ const a=i/n*6.283; g.fillRect(Math.round(X+Math.cos(a)*r),Math.round(Y+Math.sin(a)*r*0.5),1,1); } g.fillStyle=f.col2; for(let i=0;i<n;i+=3){ const a=i/n*6.283; g.fillRect(Math.round(X+Math.cos(a)*r),Math.round(Y-1+Math.sin(a)*r*0.5),1,1); } }
      else if(f.k==="slash"){ const R0=f.a, sw=Math.min(1,k*2.6); const cx2=X-Math.cos(f.ang)*R0*0.5, cy2=Y-Math.sin(f.ang)*R0*0.35; for(let s=-1.15;s<=1.15;s+=0.09){ if((s+1.15)/2.3>sw) break; const th=f.ang+s, px_=cx2+Math.cos(th)*R0, py_=cy2+Math.sin(th)*R0*0.7; g.fillStyle=f.col; g.fillRect(Math.round(px_),Math.round(py_),2,2); g.fillStyle=f.col2; g.fillRect(Math.round(cx2+Math.cos(th)*(R0-1)),Math.round(cy2+Math.sin(th)*(R0-1)*0.7),1,1); } }
      else if(f.k==="bolt"){ if(f.t<f.d*0.7||((f.t/30)|0)%2===0){ let px_=X+((f.a&7)-3), py_=Y-72; const segs=8; for(let i=1;i<=segs;i++){ const nx=i===segs?X:X+(hsh(f.a,i,3)-0.5)*14*(1-i/segs), ny=Y-72+(72*i/segs); plotLine(px_-1,py_,nx-1,ny,f.col,3); plotLine(px_,py_,nx,ny,f.col2,1); px_=nx; py_=ny; } } }
      else if(f.k==="pillar"){ const hh=f.b*Math.min(1,k*5), w=f.a; g.fillStyle=f.col; g.globalAlpha=(1-k)*0.3; g.fillRect(Math.round(X-w/2),Math.round(Y-hh),w,hh); g.globalAlpha=(1-k)*0.55; g.fillStyle=f.col2; g.fillRect(Math.round(X-w/4),Math.round(Y-hh),Math.max(1,w>>1),hh); }
      else if(f.k==="spikes"){ for(let i=0;i<4;i++){ const bx=Math.round(X+(i-1.5)*5), hh=Math.round(f.a*Math.min(1,k*3.5)*(1-Math.max(0,k-0.5)*1.2)); if(hh<1) continue; g.fillStyle=f.col; g.fillRect(bx-1,Math.round(Y)-hh,3,hh); g.fillStyle=f.col2; g.fillRect(bx,Math.round(Y)-hh-1,1,2); } }
    }
    g.globalAlpha=1;
  }
  function drawParts(ox,oy){
    for(let i=0;i<parts.n;i++){ if(!parts.on[i]) continue; const l=parts.life[i]/parts.max[i], X=Math.round(ox+parts.x[i]), Y=Math.round(oy+parts.y[i]), k=parts.kd[i], s=parts.sz[i]; g.fillStyle=parts.col[i];
      if(k===2){ g.globalAlpha=l*0.45; const z=s+Math.round((1-l)*2); g.fillRect(X,Y,z,z); }
      else if(k===5){ g.globalAlpha=Math.min(1,l*1.6); if(l>0.35){ g.fillRect(X-1,Y,3,1); g.fillRect(X,Y-1,1,3); } else g.fillRect(X,Y,1,1); }
      else if(k===4){ g.globalAlpha=Math.min(1,l*1.6); g.fillRect(X-1,Y,3,1); g.fillRect(X,Y-1,1,3); }
      else if(k===3){ g.globalAlpha=Math.min(1,l*1.5); g.fillRect(X,Y,1,2); g.fillRect(X+1,Y+1,1,1); }
      else if(k===6){ g.globalAlpha=Math.min(1,l*1.5); g.fillRect(X,Y,1,2); }
      else if(k===7){ g.globalAlpha=Math.min(1,l*1.5); g.fillRect(X,Y,2,1); g.fillRect(X+1,Y+1,1,1); }
      else if(k===8){ g.globalAlpha=Math.min(1,l*1.4); g.fillRect(X,Y,2,2); g.fillRect(X+2,Y+1,1,1); }
      else if(k===1){ g.globalAlpha=Math.min(1,l*1.8); g.fillRect(X,Y,s,s); if(l<0.4){ g.fillStyle="#7a1a12"; g.fillRect(X,Y,1,1); } }
      else { g.globalAlpha=Math.max(0,l); g.fillRect(X,Y,s,s); } }
    g.globalAlpha=1;
  }
  function draw(now){
    const sxo=(shake&&!reduced)?Math.round((Math.random()-0.5)*2*shake):0, syo=(shake&&!reduced)?Math.round((Math.random()-0.5)*2*shake):0;
    g.setTransform(cv.width/W,0,0,cv.height/H,0,0); g.imageSmoothingEnabled=true; g.imageSmoothingQuality="high";
    const _pk=biome+W+"x"+H+"|"+cv.width+(window.MRTAC_ART&&window.MRTAC_ART.ok?"p"+(window.MRTAC_ART.biomeReady(biome)?"b":""):"");
    if(!bgCv||bgKey!==_pk){ bgCv=mkBg(); bgKey=_pk; } g.drawImage(bgCv,0,0,W,H); g.imageSmoothingEnabled=false;
    const ccx=Math.round(cam.x)-sxo, ccy=Math.round(cam.y)-syo, ox=W/2-ccx, oy=H/2-ccy, fl=!reduced;
    order.length=0; trapMap.clear(); (st.traps||[]).forEach(t=>trapMap.set(t.x+","+t.y,t.team));
    st.units.forEach(u=>{ let v=vis.get(u.id); if(!v){ R.syncUnit(u); v=vis.get(u.id); v.alpha=0; } if(v.alpha>0.01||(u.crystal&&!u.alive&&!u.gone)) order.push(u); });
    order.sort((a,b)=>{const va=vis.get(a.id),vb=vis.get(b.id);return (va.y+va.x)*0+rdep(va.x,va.y)-rdep(vb.x,vb.y)||va.z-vb.z;});
    let ui=0; const rw=rot%2?map.h:map.w, rh=rot%2?map.w:map.h, nd=rw+rh-1, ph=(now/210)|0;
    for(let d=0;d<nd;d++){
      for(let X=Math.max(0,d-rh+1);X<=Math.min(rw-1,d);X++){
        const Y=d-X, x=ux(X,Y), y=uy(X,Y), c=map.cells[y][x], t=tiles[y*map.w+x], p=proj(x,y,c.z);
        const tx=Math.round(ox+p.x)-16, ty=Math.round(oy+p.y)-t.up;
        if(tx>W||tx<-40||ty>H||ty<-80-OBJ_UP) continue;
        if(t.hr){ g.imageSmoothingEnabled=true; g.drawImage(t.cv,tx,ty,32,t.cv.height/t.hr); g.imageSmoothingEnabled=false; } else g.drawImage(t.cv,tx,ty);
        if(t.shim&&fl&&now){ const sd=t.seed; g.fillStyle=t.shim===2?"#ffd36a":"#d8f4ff"; g.globalAlpha=0.6; for(let i=0;i<3;i++){ const q=(ph+sd+i*5)%9; if(q<3){ const yy=ty+t.up-5+((sd*(i+3))%9)-4, xx=tx+9+((sd*(i+7))%15)-2+((i*7)%5); g.fillRect(xx,yy+((q===1)?0:1),q===1?4:2,1); } } g.globalAlpha=1; }
        const mk0=marks.size&&marks.get(x+","+y); if(mk0) drawHL(mk0,tx,ty+t.up-8);
        const k=hl.get(x+","+y); if(k) drawHL(k,tx,ty+t.up-8);
        if(castFx&&castFx.a>0&&castFx.set.has(x+","+y)){ g.globalAlpha=castFx.a*0.9; drawHL(castFx.hostile?4:7,tx,ty+t.up-8); g.globalAlpha=1; }
        if(trapMap.size&&trapMap.has(x+","+y)){ const ty2=ty+t.up-8; g.fillStyle="#0b0706"; g.fillRect(tx+11,ty2+5,10,6); g.fillStyle=trapMap.get(x+","+y)==="a"?"#7fd06a":"#e0553c"; g.fillRect(tx+12,ty2+6,8,1); g.fillRect(tx+12,ty2+9,8,1); g.fillRect(tx+15,ty2+5,2,6); }
        if(cursor&&cursor.x===x&&cursor.y===y){ drawHL(6,tx,ty+t.up-8); }
      }
      while(ui<order.length){ const v=vis.get(order[ui].id); if(Math.ceil(rdep(v.x,v.y)-1e-6)>d) break; drawUnit(order[ui],v,now); ui++; }
    }
    while(ui<order.length){ drawUnit(order[ui],vis.get(order[ui].id),now); ui++; }
    { const gids=[]; if(marker) gids.push(marker); if(cursor){ const cu=C.tacAt(st,cursor.x,cursor.y); if(cu&&cu.id!==marker) gids.push(cu.id); }
      gids.forEach(id=>{ const mu=order.find(u=>u.id===id); const mv=mu&&vis.get(id); if(!mu||!mv||!mu.alive||mv.alpha<0.3) return; const md=rdep(mv.x,mv.y), mp=proj(mv.x,mv.y,mv.z);
        const occ=order.some(o=>{ if(o===mu||!o.alive) return false; const w=vis.get(o.id); if(!w||w.alpha<0.3||rdep(w.x,w.y)<=md) return false; const op=proj(w.x,w.y,w.z); const dy=op.y-mp.y; return Math.abs(op.x-mp.x)<=19&&dy>=0&&dy<=46; });
        if(occ){ const a0=mv.alpha; mv.alpha=a0*0.55; try{ drawUnit(mu,mv,now); }finally{ mv.alpha=a0; } } }); }
    /* torce: fiamme animate sulle colonne */
    if(fl&&now) for(const L of lights){ if(!L.fl) continue; const X=Math.round(ox+L.x), Y=Math.round(oy+L.y); if(X<-4||X>W+4||Y<-6||Y>H+6) continue; const f=(((now/85)|0)+L.ph)%3; g.fillStyle="#ff7a2a"; g.fillRect(X-1,Y-1,3,3); g.fillStyle="#ffd36a"; g.fillRect(X,Y-(f===1?3:2),1,3); g.fillStyle="#fff2b0"; g.fillRect(X,Y,1,1); if(f===2){ g.fillStyle="#ff9a3c"; g.fillRect(X+1,Y-3,1,1); } }
    /* proiettile con scia */
    if(cur&&cur.proj){ const X=Math.round(ox+cur.px), Y=Math.round(oy+cur.py), c0=cur.e.elem==="fiamma"?"#ff7a2a":cur.e.elem==="ombra"?"#a070e8":cur.e.elem==="gelo"?"#bdefff":cur.e.elem==="fulmine"?"#ffe85a":"#f3ead4"; g.fillStyle=c0; g.globalAlpha=0.35; g.fillRect(X-4,Y,2,1); g.fillRect(X-2,Y,2,1); g.globalAlpha=1; g.fillRect(X-1,Y,3,1); g.fillRect(X,Y-1,1,3); if(cur.e.kind==="magic"||cur.e.t==="cast"){g.fillStyle="#fff";g.fillRect(X,Y,1,1);} }
    /* ambiente: moltiplicazione di bioma, nebbia, luci */
    g.globalCompositeOperation="multiply"; g.fillStyle=AMBC[biome]||"#ffffff"; g.fillRect(0,0,W,H); g.globalCompositeOperation="source-over";
    const full=lvl();
    if(full&&!reduced&&now){ if(!fogCv||fogBiome!==biome){ fogCv=mkFog(); fogBiome=biome; } const bb=bounds(); g.save(); g.beginPath(); g.rect(Math.round(ox+bb.x0),Math.round(oy+bb.y0+10),Math.round(bb.x1-bb.x0),Math.round(bb.y1-bb.y0-10)); g.clip(); g.imageSmoothingEnabled=true; g.globalAlpha=0.3; const fw=192, ofx=-((now/70)%fw), ofy=-((now/260)%80); for(let yy=H*0.3-20+ofy*0.2;yy<H;yy+=80) for(let xx=ofx;xx<W;xx+=fw) g.drawImage(fogCv,Math.round(xx),Math.round(yy),fw,80); g.globalAlpha=1; g.imageSmoothingEnabled=false; g.restore(); }
    g.globalCompositeOperation="lighter"; g.imageSmoothingEnabled=true;
    if(full){ for(const L of lights){ const X=ox+L.x, Y=oy+L.y, r0=L.r; if(X<-r0||X>W+r0||Y<-r0||Y>H+r0) continue; const fk=(fl&&now)?(1+0.08*Math.sin(now/90+L.ph)+0.05*Math.sin(now/37+L.ph*2)):1; const r=r0*fk; g.globalAlpha=L.k==="lava"?0.38:L.k==="amber"?0.7:0.75; g.drawImage(lightSpr(L.k),Math.round(X-r),Math.round(Y-r),Math.round(r*2),Math.round(r*2)); } g.globalAlpha=1;
      if(marker!=null){ const mv=vis.get(marker); if(mv){ const p=proj(mv.x,mv.y,mv.z); g.globalAlpha=0.55; g.drawImage(lightSpr("amber"),Math.round(ox+p.x-30),Math.round(oy+p.y-40),60,60); g.globalAlpha=1; } } }
    for(const l of dls){ if(!l.on) continue; const k=l.t/l.d, a=Math.max(0,(k<0.15?k/0.15:1-(k-0.15)/0.85))*l.a; if(a<=0) continue; const r=l.r*(0.8+0.3*k); g.globalAlpha=a; g.drawImage(lightSpr(l.k),Math.round(ox+l.x-r),Math.round(oy+l.y-r),Math.round(r*2),Math.round(r*2)); }
    g.globalAlpha=1; g.globalCompositeOperation="source-over"; g.imageSmoothingEnabled=false;
    drawFx(ox,oy); drawParts(ox,oy);
    if(full&&!reduced&&now){ const ap=AMBP[biome]||AMBP.cripta; g.fillStyle=ap[0]; for(let i=0;i<amb.n;i++){ const tw=ap[3]?(0.35+0.65*Math.max(0,Math.sin(now/400+amb.ph[i]))):0.6; g.globalAlpha=tw*0.8; g.fillRect(Math.round(amb.x[i]),Math.round(amb.y[i]),1,1); } g.globalAlpha=1; }
    if(!vigCv||vigKey!==W+"x"+H){ vigCv=mkVig(); vigKey=W+"x"+H; } g.imageSmoothingEnabled=true; g.drawImage(vigCv,0,0); g.imageSmoothingEnabled=false;
    for(const f of floats){ if(!f.on) continue; const k=f.t/DUR.float, ez=1-(1-Math.min(1,k*1.6))*(1-Math.min(1,k*1.6)), yy=Math.round(oy+f.y-ez*14), sc=(k<0.14&&f.sc<3)?f.sc+1:f.sc, xx=Math.round(ox+f.x-(f.s.length*2*sc)); g.globalAlpha=k>0.8?Math.max(0,1-(k-0.8)*5):1; if(f.crit&&((f.t/50)|0)%2===0&&k<0.3) g.globalAlpha=0.8; textO(g,f.s,xx,yy,f.col,sc); } g.globalAlpha=1;
  }
  function drawOv(){
    const ovNeed=!!((pathLine&&pathLine.length)||(facingArrows&&facingArrows.length)||(badges&&badges.length)||(cursor&&tileTip)||showZ||bannerT||introT>=0); if(!ovNeed&&!ovDirty) return; ovDirty=ovNeed;
    og.setTransform(dpr,0,0,dpr,0,0); og.clearRect(0,0,cssW,cssH);
    const L=parseFloat(cv.style.left)||0,T=parseFloat(cv.style.top)||0;
    const toCss=(wx,wy)=>({x:L+(W/2+wx-Math.round(cam.x))*S,y:T+(H/2+wy-Math.round(cam.y))*S});
    if(showZ&&map&&st){ const act=st.units.find(u=>u.id===st.active); const az=act?cellZ(act.x,act.y):null; og.font="700 "+Math.max(9,Math.round(S*5))+"px 'Work Sans',sans-serif"; og.textAlign="center"; og.textBaseline="middle";
      for(let yy=0;yy<map.h;yy++)for(let xx=0;xx<map.w;xx++){ const cc=map.cells[yy][xx]; if(!cc||(cc.terrain&&cc.terrain.block&&cc.terrain.id!=="colonna")) continue; const q2=proj(xx,yy,cc.z), c=toCss(q2.x,q2.y); if(c.x<-20||c.y<-20||c.x>cssW+20||c.y>cssH+20) continue;
        const dz=az==null?0:cc.z-az; og.lineWidth=3; og.strokeStyle="rgba(7,5,4,.9)"; og.fillStyle=az==null||dz===0?"#e9dcc2":(dz>0?"#ffb36a":"#8fd0ff"); const t=String(cc.z); og.strokeText(t,c.x,c.y); og.fillText(t,c.x,c.y); }
      og.textAlign="start"; og.textBaseline="alphabetic"; }
    if(pathLine&&pathLine.length){ const pts=pathLine.map(c=>{ const q2=proj(c[0],c[1],cellZ(c[0],c[1])); return toCss(q2.x,q2.y); });
      og.lineJoin="round"; og.lineCap="round";
      og.strokeStyle="rgba(8,4,3,.9)"; og.lineWidth=Math.max(4,S*2+1); og.beginPath(); pts.forEach((c,i)=>i?og.lineTo(c.x,c.y):og.moveTo(c.x,c.y)); og.stroke();
      og.strokeStyle="#bfe6ff"; og.lineWidth=Math.max(2,S); og.setLineDash([S*3,S*2]); og.beginPath(); pts.forEach((c,i)=>i?og.lineTo(c.x,c.y):og.moveTo(c.x,c.y)); og.stroke(); og.setLineDash([]);
      pts.forEach((c,i)=>{ if(i===0) return; og.fillStyle=i===pts.length-1?"#fff":"#8fd0ff"; og.strokeStyle="#0b0706"; og.lineWidth=2; og.beginPath(); og.arc(c.x,c.y,i===pts.length-1?S*2.4:S*1.2,0,6.283); og.fill(); og.stroke(); }); }
    if(facingArrows){ facingArrows.forEach(a=>{ const q2=proj(a.x,a.y,cellZ(a.x,a.y)), cc=toCss(q2.x,q2.y); og.save(); og.translate(cc.x,cc.y); og.fillStyle=a.on?"#ffd36a":"rgba(233,220,194,.85)"; og.strokeStyle="#0b0706"; og.lineWidth=2; const s=7*S/2; og.beginPath(); og.moveTo(a.dx*s*1.6,a.dy*s*1.6*0.5); og.lineTo(a.dx*s*0.4-a.dy*s*0.6,(a.dy*s*0.4+a.dx*s*0.6)*0.5); og.lineTo(a.dx*s*0.4+a.dy*s*0.6,(a.dy*s*0.4-a.dx*s*0.6)*0.5); og.closePath(); og.fill(); og.stroke(); og.restore(); }); }

    if(badges){ const PAL={void:"#090A0D",obs:"#14161B",gold:"#B69A62",gold2:"#D9BC7E",bone:"#D8CFBD",ember:"#C16B37",ok:"#6D9876",err:"#C45C54",mag:"#8876B8",info:"#7194B5"};
      og.textAlign="center"; og.textBaseline="middle";
      badges.forEach(bd=>{ const v=vis.get(bd.id); if(!v||v.alpha<0.2) return; const q2=proj(v.x,v.y,v.z), c=toCss(q2.x+v.ox,q2.y+v.oy-v.jump-(bd.up||50));
        const l1=bd.l1||"", l2=bd.l2||"", l3=bd.l3||""; const f1="700 "+(bd.sel?14:12)+"px 'Work Sans',sans-serif", f2="600 11px 'Work Sans',sans-serif", f3="700 9px 'Work Sans',sans-serif";
        og.font=f1; let w=og.measureText(l1).width; og.font=f2; w=Math.max(w,og.measureText(l2).width); if(l3){ og.font=f3; w=Math.max(w,og.measureText(l3).width+8); }
        w=Math.ceil(w+14); const h=(l3?44:l2?32:20); let x=Math.max(w/2+2,Math.min(cssW-w/2-2,c.x)), y=Math.max(h+6,c.y);
        const col=bd.kind==="heal"?PAL.ok:bd.lethal?PAL.err:bd.sel?PAL.gold2:PAL.gold;
        og.save(); og.shadowColor="rgba(0,0,0,.55)"; og.shadowBlur=6; og.fillStyle="rgba(9,10,13,"+(bd.sel?0.95:0.86)+")";
        og.beginPath(); og.moveTo(x-w/2+4,y-h); og.lineTo(x+w/2-4,y-h); og.quadraticCurveTo(x+w/2,y-h,x+w/2,y-h+4); og.lineTo(x+w/2,y-4); og.quadraticCurveTo(x+w/2,y,x+w/2-4,y); og.lineTo(c.x+5>x+w/2-6?x+w/2-6:c.x+5,y); og.lineTo(Math.max(x-w/2+6,Math.min(x+w/2-6,c.x)),y+5); og.lineTo(Math.max(x-w/2+6,c.x-5),y); og.lineTo(x-w/2+4,y); og.quadraticCurveTo(x-w/2,y,x-w/2,y-4); og.lineTo(x-w/2,y-h+4); og.quadraticCurveTo(x-w/2,y-h,x-w/2+4,y-h); og.closePath(); og.fill(); og.shadowBlur=0;
        og.lineWidth=bd.sel?2:1.2; og.strokeStyle=col; og.stroke(); og.restore();
        let ty=y-h+(l3?9:l2?10:10);
        og.font=f1; og.fillStyle=bd.kind==="heal"?PAL.ok:(bd.pct==null?PAL.bone:bd.pct>=70?PAL.ok:bd.pct>=40?PAL.gold2:PAL.ember); og.fillText(l1,x,ty);
        if(l2){ ty+=(bd.sel?15:14); og.font=f2; og.fillStyle=bd.lethal?PAL.err:PAL.bone; og.fillText(l2,x,ty); }
        if(l3){ ty+=12; og.font=f3; og.fillStyle=bd.tagCol||PAL.info; og.fillText(l3,x,ty); } }); }

    if(cursor&&tileTip&&map&&st&&cursor.x>=0&&cursor.y>=0&&cursor.x<map.w&&cursor.y<map.h){ const cc=map.cells[cursor.y][cursor.x]; if(cc){ const ec=effCell(cursor.x,cursor.y), ter=(ec.terrain&&ec.terrain.name)||""; const act=st.units.find(u=>u.id===st.active); const dz=act?cc.z-cellZ(act.x,act.y):0;
      const hasB=badges&&badges.some(b=>{ const u=st.units.find(x=>x.id===b.id); return u&&u.x===cursor.x&&u.y===cursor.y; });
      if(!hasB){ const q2=proj(cursor.x,cursor.y,cc.z), c=toCss(q2.x,q2.y+9); const t="Quota "+cc.z+(act&&dz?(" ("+(dz>0?"+":"")+dz+")"):"")+(ter?" · "+ter:"");
        og.font="600 10.5px 'Work Sans',sans-serif"; og.textAlign="center"; og.textBaseline="middle"; const w=Math.ceil(og.measureText(t).width+12), x=Math.max(w/2+2,Math.min(cssW-w/2-2,c.x)), y=Math.max(10,Math.min(cssH-10,c.y));
        og.fillStyle="rgba(9,10,13,.82)"; og.strokeStyle="rgba(182,154,98,.8)"; og.lineWidth=1; og.beginPath(); og.rect(x-w/2,y-8,w,16); og.fill(); og.stroke(); og.fillStyle="#D8CFBD"; og.fillText(t,x,y+0.5); } } }
    if(bannerT){ const vic=bannerT==="victory", age=bannerAge, e1=Math.min(1,age/320), ease=1-(1-e1)*(1-e1), hh=34*ease*2;
      og.fillStyle="rgba(7,5,4,"+(0.5*ease)+")"; og.fillRect(0,0,cssW,cssH);
      const gr=og.createLinearGradient(0,cssH/2-hh/2,0,cssH/2+hh/2); gr.addColorStop(0,"rgba(7,5,4,.1)"); gr.addColorStop(0.5,vic?"rgba(16,8,3,.97)":"rgba(24,5,5,.97)"); gr.addColorStop(1,"rgba(7,5,4,.1)"); og.fillStyle=gr; og.fillRect(0,cssH/2-hh/2,cssW,hh);
      if(ease>0.6){ og.fillStyle=vic?"#e0b46a":"#a8321f"; og.fillRect(cssW*(1-ease)/2,cssH/2-hh/2,cssW*ease,2); og.fillRect(cssW*(1-ease)/2,cssH/2+hh/2-2,cssW*ease,2); }
      og.globalAlpha=Math.min(1,Math.max(0,(age-120)/260)); og.fillStyle=vic?"#fff3d1":"#ffe1d8"; og.shadowColor="rgba(0,0,0,.95)"; og.shadowBlur=8; og.font="700 "+Math.round(Math.min(36,cssW/10))+"px Cinzel, serif"; og.textAlign="center"; og.textBaseline="middle"; og.lineJoin="round"; og.lineWidth=5; og.strokeStyle="rgba(12,5,2,.95)"; og.strokeText(vic?"VITTORIA":"SCONFITTA",cssW/2,cssH/2+1); og.fillText(vic?"VITTORIA":"SCONFITTA",cssW/2,cssH/2+1); og.shadowBlur=0; og.globalAlpha=1;
      const fa=Math.max(0,Math.min(1,(age-950)/450)); if(fa>0){ og.fillStyle="rgba(7,5,4,"+fa+")"; og.fillRect(0,0,cssW,cssH); } }
    if(introT>=0){ const D=reduced?500:1500, k=Math.min(1,introT/D);
      if(reduced){ og.fillStyle="rgba(7,5,4,"+(1-k)+")"; og.fillRect(0,0,cssW,cssH); }
      else { const ke=Math.min(1,introT/900), ez=1-Math.pow(1-ke,3), rr=ez*Math.hypot(cssW,cssH)*0.62;
        og.fillStyle="#070504"; og.beginPath(); og.rect(0,0,cssW,cssH); og.arc(cssW/2,cssH/2,Math.max(0.1,rr),0,6.283,true); og.fill("evenodd");
        const bh=Math.round(cssH*0.1*(1-Math.max(0,(introT-1000)/500))); og.fillStyle="#070504"; og.fillRect(0,0,cssW,bh); og.fillRect(0,cssH-bh,cssW,bh);
        const ta=introT<260?introT/260:introT>1050?Math.max(0,1-(introT-1050)/450):1; if(ta>0){ og.globalAlpha=ta; og.textAlign="center"; og.textBaseline="middle"; og.fillStyle="#e0b46a"; og.shadowColor="rgba(255,150,40,.7)"; og.shadowBlur=12; let fs0=Math.round(Math.min(30,cssW/12)); const tl=String(introLabel).toUpperCase(), maxW=Math.max(180,cssW-116); og.font="700 "+fs0+"px Cinzel, serif"; let lns=[tl];
        if(og.measureText(tl).width>maxW){ const ws=tl.split(" "); let bi=1,bd=1e9; for(let i=1;i<ws.length;i++){ const d=Math.abs(og.measureText(ws.slice(0,i).join(" ")).width-og.measureText(ws.slice(i).join(" ")).width); if(d<bd){ bd=d; bi=i; } } if(ws.length>1) lns=[ws.slice(0,bi).join(" "),ws.slice(bi).join(" ")]; while(fs0>13&&lns.some(l=>og.measureText(l).width>maxW)){ fs0--; og.font="700 "+fs0+"px Cinzel, serif"; } }
        const ex=(lns.length-1)*fs0*0.6; lns.forEach((l,i)=>og.fillText(l,cssW/2,cssH*0.42+(i-(lns.length-1)/2)*fs0*1.15)); og.shadowBlur=0; if(introSub){ og.fillStyle="#d8c8a0"; og.font="600 "+Math.round(Math.min(15,cssW/26))+"px 'Work Sans', sans-serif"; og.fillText(introSub,cssW/2,cssH*0.42+ex+Math.min(34,cssW/10)); } og.fillStyle="#8a6638"; const lw=Math.min(cssW*0.5,220)*ez; og.fillRect(cssW/2-lw/2,cssH*0.42+ex+Math.min(52,cssW/7.5),lw,2); og.globalAlpha=1; } } }
  }
  R.clearBanner=function(){ bannerT=null; };
  R.destroy=function(){ try{ window.MRTAC_ART&&window.MRTAC_ART.off(R.artReady); }catch(e){} if(raf) cancelAnimationFrame(raf); raf=0; if(tmr) clearTimeout(tmr); tmr=0; document.removeEventListener("visibilitychange",onVis); st=null; try{cv.remove();ov.remove();}catch(e){} };
  R.cv=cv; R.ov=ov; R.proj=proj; R.cam=cam; R.stats=function(){return {S,W,H,raf:!!raf,q:q.length,cur:!!cur,fx:lvl(),ema:drawEma,frames};};
  return R;
}
return {create, GL};
})();

/*TAC_WORLD_BEGIN*/
/* =====================  MRTAC_WORLD 1.10.0: cliente del mondo vivente (sola lettura + azioni di bottega)  =====================
   Fuori dal nucleo testabile. Nessun SDK, nessuna chiave: fetch REST verso Appwrite, progetto pubblico, sessione anonima solo per le azioni.
   Non tocca mai il salvataggio se non per tmissions.wv (additivo) quando una bottega esegue davvero un'azione. Ogni errore ripiega sul mondo locale. */
var MRTAC_WORLD=(function(){
"use strict";
const EP="https://cloud.appwrite.io/v1", PRJ="6b0d864c002ec2025240", DB="hollowmark";
const CK="mr_world_v1", ONK="mr_world_on", VERSION=1;
const TIMEOUT=6000, FRESH=30*60000, STALE=48*3600000, QMAX=48*3600000, TICK_MS=5400000, MINGAP=45000;
const DEP_PCT=0.05, PRE_TICKS=32, TICKS_DAY=4, DAY_H=TICKS_DAY*TICK_MS/3600000;
const MSG_PENALE="Per colpa tua non sono riuscito a venderlo, ora mi risarcisci.";
const MSG_DEBITO="Hai un debito da saldare: finché non lo saldi nessuna bottega ti serve.";
const CATALOG={"fabbro":{"arma_lama_corta":["Lama corta","arma","comune",40],"arma_ascia_da_taglio":["Ascia da taglio","arma","comune",55],"arma_mazza_chiodata":["Mazza chiodata","arma","comune",48],"arma_lancia_corta":["Lancia corta","arma","comune",35],"arma_stocco_sottile":["Stocco sottile","arma","non_comune",90],"arma_spadone_a_due_mani":["Spadone a due mani","arma","raro",160],"arma_lama_incisa":["Lama incisa a mano","arma","raro",240],"armatura_elmo_di_ferro":["Elmo di ferro","armatura","comune",60],"armatura_scudo_tondo":["Scudo tondo","armatura","comune",45],"armatura_gambali_rinforzati":["Gambali rinforzati","armatura","non_comune",70],"attrezzo_piccone_leggero":["Piccone leggero","attrezzo","comune",38],"attrezzo_martello_da_fabbro":["Martello da fabbro","attrezzo","comune",30],"attrezzo_chiodi_sacco":["Sacco di chiodi","attrezzo","comune",8],"attrezzo_ferri_da_cavallo":["Ferri da cavallo","attrezzo","comune",20],"vario_catena_robusta":["Catena robusta","vario","comune",25]},"armaiolo":{"arma_arco_corto":["Arco corto","arma","comune",50],"arma_arco_lungo":["Arco lungo","arma","non_comune",85],"arma_balestra_leggera":["Balestra leggera","arma","non_comune",110],"munizione_frecce_mazzo":["Mazzo di frecce","munizione","comune",12],"munizione_dardi_mazzo":["Mazzo di dardi","munizione","comune",15],"armatura_giaco_di_cuoio":["Giaco di cuoio","armatura","comune",65],"armatura_corazza_a_scaglie":["Corazza a scaglie","armatura","raro",180],"armatura_scudo_rinforzato":["Scudo rinforzato","armatura","comune",75],"arma_pugnale_da_lancio":["Pugnale da lancio","arma","comune",30],"arma_lancia_lunga":["Lancia lunga","arma","comune",55],"armatura_guanti_borchiati":["Guanti borchiati","armatura","comune",40],"arma_alabarda_del_presidio":["Alabarda del presidio","arma","non_comune",130],"vario_cinghie_e_foderi":["Cinghie e foderi","vario","comune",15]},"emporio":{"vario_corda_canapa":["Corda di canapa","vario","comune",6],"vario_torcia_pece":["Torcia di pece","vario","comune",3],"vario_zaino_robusto":["Zaino robusto","vario","comune",22],"vario_otre_cuoio":["Otre di cuoio","vario","comune",8],"vario_acciarino":["Acciarino","vario","comune",5],"attrezzo_piccola_lanterna":["Piccola lanterna","attrezzo","comune",18],"vario_tenda_da_viaggio":["Tenda da viaggio","vario","comune",45],"cibo_gallette_secche":["Gallette secche","cibo","comune",4],"cibo_formaggio_stagionato":["Formaggio stagionato","cibo","comune",9],"cibo_carne_salata":["Carne salata","cibo","comune",11],"combustibile_legna_fascina":["Fascina di legna","combustibile","comune",4],"vario_mappa_regionale":["Mappa regionale","vario","non_comune",30],"vario_sacco_di_sale":["Sacco di sale","vario","comune",14],"vario_coperta_di_lana":["Coperta di lana","vario","comune",16],"vario_cassetta_serrata":["Cassetta serrata","vario","non_comune",60],"vario_bussola_di_ottone":["Bussola di ottone","vario","raro",120],"attrezzo_rete_da_pesca":["Rete da pesca","attrezzo","comune",20]},"locanda":{"cibo_zuppa_di_orzo":["Zuppa d'orzo","cibo","comune",5],"cibo_stufato_del_giorno":["Stufato del giorno","cibo","comune",9],"cibo_pane_e_lardo":["Pane e lardo","cibo","comune",4],"cibo_torta_di_noci":["Torta di noci","cibo","comune",7],"bevanda_birra_scura":["Birra scura","bevanda","comune",4],"bevanda_sidro_di_mele":["Sidro di mele","bevanda","comune",4],"bevanda_vino_rosso_della_valle":["Vino rosso della valle","bevanda","non_comune",12],"bevanda_liquore_di_ginepro":["Liquore di ginepro","bevanda","non_comune",18],"bevanda_vino_invecchiato":["Vino invecchiato in botte","bevanda","raro",55],"servizio_stanza_per_la_notte":["Stanza per la notte","servizio","comune",15],"servizio_letto_in_camerata":["Letto in camerata","servizio","comune",6],"servizio_bagno_caldo":["Bagno caldo","servizio","comune",5],"servizio_stalla_per_il_cavallo":["Stalla per il cavallo","servizio","comune",7]},"erborista":{"erba_radice_amara":["Radice amara","erba","comune",6],"erba_foglie_di_menta_selvatica":["Foglie di menta selvatica","erba","comune",4],"erba_fiori_di_sambuco":["Fiori di sambuco","erba","comune",5],"erba_muschio_dei_pozzi":["Muschio dei pozzi","erba","comune",9],"erba_bacche_nere":["Bacche nere","erba","comune",7],"erba_corteccia_febbrifuga":["Corteccia febbrifuga","erba","comune",12],"pozione_infuso_calmante":["Infuso calmante","pozione","comune",18],"pozione_unguento_per_ferite":["Unguento per ferite","pozione","comune",22],"pozione_tonico_ristoratore":["Tonico ristoratore","pozione","non_comune",30],"pozione_antidoto_semplice":["Antidoto semplice","pozione","non_comune",35],"pozione_filtro_della_notte":["Filtro della notte","pozione","raro",90],"pozione_elisir_di_vigore":["Elisir di vigore","pozione","raro",120],"vario_bende_pulite":["Bende pulite","vario","comune",6]}};
const ITEM={}; Object.keys(CATALOG).forEach(t=>Object.keys(CATALOG[t]).forEach(id=>{ const x=CATALOG[t][id]; ITEM[id]={id,nome:x[0],cat:x[1],rar:x[2],prezzo:x[3]}; }));
const RAR_NOME={comune:"comune",non_comune:"non comune",raro:"raro"};
const KIND_NOME={fabbro:"Fabbro",armaiolo:"Armaiolo",emporio:"Emporio",locanda:"Locanda",erborista:"Erborista"};
const G=typeof globalThis!=="undefined"?globalThis:(typeof window!=="undefined"?window:{});
const W={VERSION,MSG_PENALE,MSG_DEBITO,ITEM,KIND_NOME,RAR_NOME,_now:null,_sleep:null};
let host={}, mem=null, listeners=[], busy=null, flushing=null, lastErr=null, unsupported="", fails=0, nextTry=0, booted=false, note=null;
const now=()=>W._now?W._now():Date.now();
const sleep=ms=>W._sleep?W._sleep(ms):new Promise(r=>setTimeout(r,ms));
const ls=()=>{ try{ return G.localStorage||null; }catch(e){ return null; } };
function clean(s,n){ return String(s==null?"":s).replace(/[\u0000-\u001f\u007f<>]/g," ").slice(0,n||200); }
function num(v,lo,hi,d){ v=+v; return isFinite(v)?Math.max(lo,Math.min(hi,v)):d; }
function blank(){ return {v:1,at:0,seed:"",rules:"",world:null,shops:{},agents:{},events:[],lastAck:-1,ord:[],off:0,sess:null,okOnce:false}; }
function cache(){ if(mem) return mem; let c=null; try{ const s=ls()&&ls().getItem(CK); c=s?JSON.parse(s):null; }catch(e){ c=null; }
  if(!c||typeof c!=="object"||c.v!==1) c=blank(); else { const b=blank(); Object.keys(b).forEach(k=>{ if(!(k in c)) c[k]=b[k]; }); }
  return (mem=c); }
function save(){ try{ if(mem&&ls()) ls().setItem(CK,JSON.stringify(mem)); }catch(e){} }
function enabled(){ try{ const l=ls(); return !(l&&l.getItem(ONK)==="0"); }catch(e){ return true; } }
function bind(h){ host=h||{}; }
function subscribe(fn){ listeners.push(fn); return ()=>{ listeners=listeners.filter(x=>x!==fn); }; }
function notify(){ listeners.slice().forEach(f=>{ try{ f(status()); }catch(e){} }); }
function setNote(t){ note={text:clean(t,500),at:now()}; }
function lastNote(){ return note; }
function clearNote(){ note=null; }

/* ---------- 1.10.2: testi uniformi ---------- */
function errIt(err){ const m=String(err&&err.message!==undefined?err.message:err||""); if(err&&err.name==="AbortError") return "il mondo non risponde"; if(/offline/i.test(m)) return "offline"; if(/failed to fetch|networkerror|network request|load failed|fetch|abort|timeout|timed out/i.test(m)) return "rete non raggiungibile"; if(/^http \d/.test(m)||/sessione/.test(m)) return "il mondo non risponde"; return "il mondo non risponde"; }
function nIt(x){ return String(x).replace(".",","); }
function spanDays(d){ d=Math.max(0,+d||0); const r=Math.round(d*10)/10, h=Math.round(d*DAY_H); return nIt(r)+(r===1?" giorno":" giorni")+" di gioco, circa "+h+(h===1?" ora":" ore"); }
function fixMsg(t){ return String(t==null?"":t).replace(/riservat([oa]) per (\d+) giorn([oi])(?! di gioco)/,(m,v,n)=>"riservat"+v+" per "+spanDays(+n)); }
function evActor(e){ if(!e||e.kind!=="penale") return null; const m=/^(.+?) rinuncia a /.exec(e.text)||/^La prenotazione di (.+?) per /.exec(e.text); return m?m[1].slice(0,40):null; }
function groupEvents(L,max){ max=max||3; const out=[]; let i=0; while(i<L.length){ const a=evActor(L[i]); if(a===null){ out.push(L[i]); i++; continue; } let j=i; while(j<L.length&&evActor(L[j])===a) j++; const n=j-i;
    if(n<=max){ for(let k=i;k<j;k++) out.push(L[k]); } else { const f=L[i]; out.push({id:f.id+"x",tick:f.tick,day:f.day,kind:f.kind,region:f.region,imp:f.imp,count:n,text:a+" rinuncia a un acquisto"}); } i=j; } return out; }

/* ---------- rete ---------- */
function hget(h,k){ try{ return h&&h.get?h.get(k):null; }catch(e){ return null; } }
async function http(method,path,body,opt){
  const ctl=typeof AbortController!=="undefined"?new AbortController():null; const to=setTimeout(()=>{ try{ ctl&&ctl.abort(); }catch(e){} },TIMEOUT);
  const h={"X-Appwrite-Project":PRJ}; if(body!==null&&body!==undefined) h["Content-Type"]="application/json";
  if(opt&&opt.auth){ const se=cache().sess; if(se){ if(se.secret) h["X-Appwrite-Session"]=se.secret; if(se.fb) h["X-Fallback-Cookies"]=se.fb; } }
  try{
    const r=await G.fetch(EP+path,{method,headers:h,body:(body!==null&&body!==undefined)?JSON.stringify(body):undefined,signal:ctl?ctl.signal:undefined,credentials:"omit",mode:"cors"});
    const txt=await r.text(); let j=null; try{ j=txt?JSON.parse(txt):null; }catch(e){ j=null; }
    const d=hget(r.headers,"date"); if(d){ const t=Date.parse(d); if(isFinite(t)) cache().off=t-now(); }
    return {ok:!!r.ok,status:r.status|0,json:j,hdr:r.headers};
  } finally{ clearTimeout(to); }
}
const sel=a=>({method:"select",values:a}), lim=n=>({method:"limit",values:[n]});
async function rows(table,qs){
  const q=qs.map((x,i)=>"queries%5B"+i+"%5D="+encodeURIComponent(JSON.stringify(x))).join("&");
  const r=await http("GET","/tablesdb/"+DB+"/tables/"+table+"/rows?"+q);
  if(!r.ok||!r.json||!Array.isArray(r.json.rows)) throw new Error("http "+r.status);
  return r.json.rows;
}
function srvNow(){ return now()+(cache().off||0); }

/* ---------- normalizzazione (i dati arrivano da un database pubblico: mai fidarsi) ---------- */
function normShop(r){
  if(!r||typeof r!=="object") return null; const id=clean(r.shopId||r.$id,32); if(!id) return null;
  let st=[]; try{ const a=JSON.parse(r.stock||"[]"); if(Array.isArray(a)) st=a; }catch(e){ st=[]; }
  const stock=[]; let ign=0; st.forEach(x=>{ if(!x||!ITEM[x.id]){ ign++; return; } const q=num(x.q,0,99,0), p=num(x.p,1,1e6,0); if(q>0&&p>0) stock.push({id:ITEM[x.id].id,q:Math.round(q),p:Math.round(p)}); });
  return {id,name:clean(r.name,64),region:clean(r.regionKey,32),kind:clean(r.kind,24),ownerId:clean(r.ownerId,32),ownerName:clean(r.ownerName,64),ownerAge:Math.round(num(r.ownerAge,0,200,0)),
    open:r.open!==false,reopenMs:num(r.reopenMs,0,1e15,0),epoch:Math.round(num(r.stockEpoch,0,1e6,0)),tick:Math.round(num(r.updatedTick,0,1e9,0)),stock,ign};
}
function normEvent(r){ if(!r||typeof r!=="object") return null; const imp=Math.round(num(r.importance,0,9,0)); const tx=clean(r.text,400); if(!tx) return null;
  return {id:clean(r.$id,36),tick:Math.round(num(r.tick,0,1e9,0)),day:Math.round(num(r.day,0,1e9,0)),kind:clean(r.kind,24),region:clean(r.regionKey,32),text:tx,imp}; }
function normOrder(r){ if(!r||typeof r!=="object") return null; const st=clean(r.status,16); if(st!=="open"&&st!=="debt") return null;
  return {id:clean(r.orderId||r.$id,36),shop:clean(r.shopId,32),item:clean(r.itemId,64),st,price:Math.round(num(r.price,0,1e7,0)),dep:Math.round(num(r.deposit,0,1e7,0)),exp:Math.round(num(r.expiresTick,0,1e9,0)),debt:Math.round(num(r.debt,0,1e9,0))}; }

/* ---------- aggiornamento ---------- */
function refresh(o){ if(busy) return busy; busy=(async()=>{ try{ return await doRefresh(o||{}); } finally{ busy=null; } })(); return busy; }
async function doRefresh(o){
  if(!enabled()) return status();
  const c=cache();
  if(G.navigator&&G.navigator.onLine===false){ lastErr="offline"; notify(); return status(); }
  if(!o.force){ if(now()<nextTry) return status(); if(c.at&&now()-c.at<MINGAP&&!lastErr) return status(); }
  try{
    const wr=await rows("world",[sel(["seed","rulesVersion","tick","day","season","lastTickAt"]),lim(1)]);
    const w=wr[0]; if(!w||typeof w!=="object") throw new Error("mondo vuoto");
    const rv=clean(w.rulesVersion,16);
    if(!/^1\.\d+/.test(rv)){ unsupported=rv||"?"; lastErr="regole"; notify(); return status(); }
    unsupported="";
    const tick=Math.round(num(w.tick,0,1e9,0)), seed=clean(w.seed,32);
    if((c.seed&&c.seed!==seed)||(c.world&&tick<c.world.tick)){ c.shops={}; c.agents={}; c.events=[]; c.lastAck=-1; c.ord=[]; }
    const changed=!c.world||c.world.tick!==tick;
    const sh=await rows("shops",[sel(["shopId","regionKey","kind","name","ownerId","ownerName","ownerAge","open","reopenMs","stockEpoch","stock","updatedTick"]),lim(100)]);
    sh.forEach(r=>{ const s=normShop(r); if(!s) return; const old=c.shops[s.id]; if(old&&old.tick>s.tick) return; c.shops[s.id]=s; });
    const live={}; sh.forEach(r=>{ const k=clean(r&&(r.shopId||r.$id),32); if(k) live[k]=1; }); Object.keys(c.shops).forEach(k=>{ if(!live[k]&&sh.length) delete c.shops[k]; });
    c.world={tick,day:Math.round(num(w.day,0,1e9,0)),season:clean(w.season,16),lastTickAt:clean(w.lastTickAt,40)}; c.rules=rv; c.seed=seed;
    if(changed||!c.events.length){
      try{ const ag=await rows("agents",[sel(["key","name","role","regionKey","alive","mode","lastActTick"]),lim(200)]); const m={}; ag.forEach(r=>{ if(!r||typeof r!=="object") return; const k=clean(r.key||r.$id,32); if(k) m[k]={id:k,name:clean(r.name,64),role:clean(r.role,32),region:clean(r.regionKey,32),alive:r.alive!==false,mode:clean(r.mode,8),last:Math.round(num(r.lastActTick,0,1e9,0))}; }); c.agents=m; }catch(e){}
      try{ const ev=await rows("events",[sel(["tick","day","kind","regionKey","text","importance"]),{method:"greaterThanEqual",attribute:"importance",values:[2]},{method:"orderDesc",attribute:"tick"},lim(60)]); const L=[]; ev.forEach(r=>{ const e=normEvent(r); if(e&&e.imp>=2) L.push(e); }); c.events=L; }catch(e){}
    }
    if(c.lastAck<0) c.lastAck=tick;
    if(c.sess&&c.sess.id) await loadOrders();
    c.at=now(); c.okOnce=true; lastErr=null; fails=0; nextTry=0; save(); notify();
    return status();
  }catch(err){
    lastErr=errIt(err); fails=Math.min(fails+1,8); nextTry=now()+Math.min(30*60000,15000*Math.pow(2,fails)); notify(); return status();
  }
}
async function loadOrders(){
  const c=cache(); if(!(c.sess&&c.sess.id)) return;
  try{ const od=await rows("orders",[sel(["orderId","shopId","itemId","status","price","deposit","expiresTick","debt"]),{method:"equal",attribute:"playerKey",values:[c.sess.id]},lim(100)]); const L=[]; od.forEach(r=>{ const x=normOrder(r); if(x) L.push(x); }); c.ord=L; save(); }catch(e){}
}

/* ---------- letture per l'interfaccia ---------- */
function status(){
  const c=cache(), en=enabled(); const age=c.at?now()-c.at:Infinity; let mode="local", why="";
  if(!en){ mode="off"; why="spento"; }
  else if(unsupported){ mode="local"; why="regole non supportate ("+unsupported+")"; }
  else if(c.world&&age<=STALE){ mode=(age<=FRESH&&!lastErr)?"live":"cache"; if(lastErr) why=lastErr; }
  else why=lastErr||"nessun dato";
  const wv_=wvPeek();
  return {mode,enabled:en,why,tick:c.world?c.world.tick:0,day:c.world?c.world.day:0,season:c.world?c.world.season:"",ageMin:isFinite(age)?Math.round(age/60000):-1,pending:wv_?wv_.q.length:0,rules:c.rules,at:c.at};
}
function usable(){ const s=status(); return s.mode==="live"||s.mode==="cache"; }
function regionOk(id){ try{ return !(host.regionOpen&&host.regionOpen(id)===false); }catch(e){ return true; } }
function shops(regionId){ if(!usable()) return []; const c=cache(); return Object.keys(c.shops).sort().map(k=>c.shops[k]).filter(s=>!regionId||s.region===regionId).map(shopView); }
function shop(id){ if(!usable()) return null; const s=cache().shops[id]; return s?shopView(s):null; }
function shopView(s){
  const dead=!s.open&&s.reopenMs>0;
  return {id:s.id,name:s.name,region:s.region,kind:s.kind,kindName:KIND_NOME[s.kind]||s.kind,open:s.open,dead,reopenMs:s.reopenMs,epoch:s.epoch,
    owner:{id:s.ownerId,name:s.ownerName,age:s.ownerAge,dead},
    stock:s.stock.map(x=>{ const it=ITEM[x.id]; return {id:x.id,nome:it.nome,cat:it.cat,rar:it.rar,rarName:RAR_NOME[it.rar]||it.rar,qty:x.q,price:x.p}; })};
}
function closedLeft(s){ if(!s||s.open||!(s.reopenMs>0)) return null; return Math.max(0,s.reopenMs-srvNow()); }
function fmtLeft(ms){ const t=Math.ceil(ms/1000), h=Math.floor(t/3600), m=Math.floor(t%3600/60), s=t%60, p=n=>(n<10?"0":"")+n; return p(h)+":"+p(m)+":"+p(s); }
function agent(id){ const a=cache().agents[id]; return a&&usable()?a:null; }
function events(o){ o=o||{}; if(!usable()) return []; let L=cache().events.filter(e=>regionOk(e.region)); if(o.regionId) L=L.filter(e=>e.region===o.regionId||!e.region); if(o.minImportance) L=L.filter(e=>e.imp>=o.minImportance); return L.slice(0,o.limit||20); }
function whileAway(){
  if(!usable()) return null; const c=cache(); if(!c.world||c.lastAck<0) return null;
  const all=c.events.filter(e=>e.tick>c.lastAck&&e.imp>=2&&regionOk(e.region)); if(!all.length) return null;
  const pick=all.slice().sort((a,b)=>b.imp-a.imp||b.tick-a.tick).slice(0,8).sort((a,b)=>a.tick-b.tick);
  const days=all.map(e=>e.day); return {fromDay:Math.min.apply(null,days),toDay:c.world.day,items:pick,more:Math.max(0,all.length-pick.length),truncated:c.events.length>=60};
}
function ackAway(){ const c=cache(); if(c.world){ c.lastAck=c.world.tick; save(); } }
function orders(shopId){ return cache().ord.filter(o=>o.st==="open"&&(!shopId||o.shop===shopId)).map(o=>({id:o.id,shop:o.shop,item:o.item,nome:(ITEM[o.item]||{}).nome||"merce",price:o.price,deposit:o.dep,rest:Math.max(0,o.price-o.dep),expTick:o.exp,hoursLeft:cache().world?Math.max(0,Math.round((o.exp-cache().world.tick)*TICK_MS/3600000*10)/10):null,daysLeft:cache().world?Math.max(0,(o.exp-cache().world.tick)/TICKS_DAY):null})); }
function debt(shopId){ return cache().ord.filter(o=>o.st==="debt"&&(!shopId||o.shop===shopId)).reduce((a,o)=>a+o.debt,0); }
function ordOf(shopId,itemId){ return cache().ord.find(o=>o.st==="open"&&o.shop===shopId&&o.item===itemId)||null; }

/* ---------- registro nel salvataggio (additivo: tmissions.wv) ---------- */
function tmo(){ try{ return host.tm?host.tm():null; }catch(e){ return null; } }
function wvFix(w){ if(!w.tx||typeof w.tx!=="object") w.tx={}; if(!Array.isArray(w.q)) w.q=[]; if(!Array.isArray(w.log)) w.log=[]; return w; }
function wvPeek(){ const t=tmo(); return t&&t.wv&&typeof t.wv==="object"?wvFix(t.wv):null; }
function wv(){ const t=tmo(); if(!t) return null; if(!t.wv||typeof t.wv!=="object") t.wv={v:1}; return wvFix(t.wv); }
function persist(){ try{ host.persist&&host.persist(); }catch(e){} }
function logIt(w,x){ w.log.unshift({t:now(),x:clean(x,300)}); if(w.log.length>20) w.log.length=20; }
function pruneTx(w){ const k=Object.keys(w.tx); if(k.length>200){ k.sort((a,b)=>(w.tx[a].t||0)-(w.tx[b].t||0)).slice(0,k.length-200).forEach(x=>{ delete w.tx[x]; }); } }
function newId(){ return ("a"+now().toString(36)+Math.random().toString(36).slice(2,10)).slice(0,36); }

/* ---------- azioni ---------- */
function act(kind,shopId,itemId){
  if(!enabled()) return {ok:false,msg:"Il mondo vivente è spento."};
  if(["preordina","ritira","rinuncia","salda","acquista"].indexOf(kind)<0) return {ok:false,msg:"Azione sconosciuta."};
  if(!tmo()) return {ok:false,msg:"Serve un eroe per commerciare."};
  const w=wvPeek()||{q:[]};
  const c=cache(), hero=host.hero?host.hero():null, gold=hero?Math.max(0,hero.gold|0):0, sh=shopId?c.shops[shopId]:null;
  if(kind!=="salda"&&!sh) return {ok:false,msg:"Bottega sconosciuta."};
  const key=kind+"|"+(shopId||"")+"|"+(itemId||"");
  const dup=w.q.find(e=>e.key===key); if(dup) return {ok:true,dup:true,id:dup.id,msg:"Richiesta già inviata: aspetto la risposta del mondo."};
  const dt=debt();
  if(dt>0&&(kind==="preordina"||kind==="acquista"||kind==="ritira")) return {ok:false,msg:MSG_DEBITO,debt:dt};
  if(sh&&!sh.open&&kind!=="rinuncia") return {ok:false,msg:"La bottega è chiusa."};
  let a=0,p=0; const stk=sh&&itemId?sh.stock.find(x=>x.id===itemId):null;
  if(kind==="preordina"){ if(!stk||stk.q<1) return {ok:false,msg:"Oggetto esaurito."}; if(ordOf(shopId,itemId)) return {ok:false,msg:"Hai già prenotato questo oggetto."}; p=stk.p; const need=Math.max(1,Math.round(p*DEP_PCT)); if(gold<need) return {ok:false,msg:"Oro insufficiente: per l'anticipo servono almeno "+need+" monete."}; }
  else if(kind==="acquista"){ if(!stk||stk.q<1) return {ok:false,msg:"Oggetto esaurito."}; p=stk.p; if(gold<p) return {ok:false,msg:"Oro insufficiente: servono "+p+" monete."}; }
  else if(kind==="ritira"){ const o=ordOf(shopId,itemId); if(!o) return {ok:false,msg:"Non hai prenotato questo oggetto."}; p=o.price; const need=Math.max(0,o.price-o.dep); if(gold<need) return {ok:false,msg:"Oro insufficiente: restano da versare "+need+" monete."}; }
  else if(kind==="rinuncia"){ if(!ordOf(shopId,itemId)) return {ok:false,msg:"Non hai prenotato questo oggetto."}; }
  else if(kind==="salda"){ const tot=debt(shopId||""); if(tot<=0) return {ok:false,msg:"Non hai debiti."}; if(gold<=0) return {ok:false,msg:"Oro insufficiente per saldare il debito."}; a=Math.min(gold,tot); }
  const e={id:newId(),key,k:kind,s:shopId||"",i:itemId||"",a,p,t:now(),st:0};
  wv().q.push(e); persist(); flush().catch(()=>{});
  return {ok:true,queued:true,id:e.id,msg:status().mode==="live"?"Richiesta inviata.":"Sei senza rete: la richiesta parte appena il mondo risponde."};
}
function flush(){ if(flushing) return flushing; flushing=(async()=>{ try{ return await doFlush(); } finally{ flushing=null; notify(); } })(); return flushing; }
async function doFlush(){
  const w=wvPeek(); if(!w||!w.q.length||!enabled()) return 0; if(G.navigator&&G.navigator.onLine===false) return 0; let n=0;
  for(const e of w.q.slice()){
    if(now()-e.t>QMAX){ drop(w,e,"Una richiesta alla bottega è rimasta senza risposta per troppo tempo e non è stata eseguita."); continue; }
    try{ if(await sendOne(e)) n++; }catch(err){ lastErr=errIt(err); break; }
  }
  return n;
}
function drop(w,e,msg){ w.q=w.q.filter(x=>x.id!==e.id); logIt(w,msg); setNote(msg); persist(); }
async function ensureSession(){
  const c=cache(); if(c.sess&&c.sess.id) return c.sess;
  const r=await http("POST","/account/sessions/anonymous",{});
  if(!r.ok||!r.json||!r.json.userId) throw new Error("sessione "+r.status);
  c.sess={id:clean(r.json.userId,36),secret:r.json.secret?String(r.json.secret).slice(0,400):"",fb:clean(hget(r.hdr,"x-fallback-cookies")||"",2000),at:now()}; save(); return c.sess;
}
async function sendOne(e){
  const w=wvPeek(); if(!w) return false; const se=await ensureSession();
  if(e.st<1){
    const sh=cache().shops[e.s]; const pl={shopId:e.s,itemId:e.i}; if(e.a) pl.amount=e.a;
    const r=await http("POST","/tablesdb/"+DB+"/tables/actions/rows",{rowId:e.id,data:{playerKey:se.id,kind:e.k,regionKey:clean(sh?sh.region:"",32),targetKey:clean(e.s,32),payload:JSON.stringify(pl),status:"pending"},permissions:['read("user:'+se.id+'")']},{auth:true});
    if(r.status===401&&!e.r401){ e.r401=1; cache().sess=null; save(); return sendOne(e); }
    if(r.status===409){ /* già creata: un tentativo precedente era arrivato */ }
    else if(r.status>=500||r.status===429||r.status===0) throw new Error("http "+r.status);
    else if(!r.ok){ drop(w,e,"Il mondo ha rifiutato la richiesta alla bottega (errore "+r.status+")."); return false; }
    e.st=1; persist();
  }
  for(let k=0;k<8;k++){
    const g=await http("GET","/tablesdb/"+DB+"/tables/actions/rows/"+encodeURIComponent(e.id),null,{auth:true});
    if(g.ok&&g.json&&g.json.status&&g.json.status!=="pending"){ await settle(w,e,g.json); return true; }
    if(g.status===401||g.status===403||g.status===404){ drop(w,e,"Non ho più notizie di una richiesta alla bottega: non è stata eseguita."); return false; }
    await sleep(1500);
  }
  return false;
}
function parseN(s,re){ const m=re.exec(String(s||"")); return m?parseInt(m[1],10):null; }
async function settle(w,e,row){
  if(w.tx[e.id]){ w.q=w.q.filter(x=>x.id!==e.id); persist(); return; }          // già applicata: niente doppia detrazione
  const res=clean(row.result,400), hero=host.hero?host.hero():null, c=cache(); let g=0, grant=null, shopName=(c.shops[e.s]||{}).name||"";
  if(row.status==="applied"){
    if(e.k==="preordina"){ const dep=parseN(res,/Anticipo (\d+) monete/), rest=parseN(res,/saldo (\d+)/); g=dep!=null?dep:Math.max(1,Math.round(e.p*DEP_PCT)); upsertOrd({id:"l_"+e.id,shop:e.s,item:e.i,st:"open",price:g+(rest||Math.max(0,e.p-g)),dep:g,exp:(c.world?c.world.tick:0)+PRE_TICKS,debt:0}); const s=c.shops[e.s]; if(s){ const x=s.stock.find(y=>y.id===e.i); if(x&&--x.q<=0) s.stock=s.stock.filter(y=>y!==x); } }
    else if(e.k==="ritira"){ const o=ordOf(e.s,e.i); const r=parseN(res,/restano da versare (\d+) monete/); g=r!=null?r:(o?Math.max(0,o.price-o.dep):0); grant={id:e.i,shop:e.s}; c.ord=c.ord.filter(x=>!(x.st==="open"&&x.shop===e.s&&x.item===e.i)); }
    else if(e.k==="acquista"){ g=e.p; grant={id:e.i,shop:e.s}; const s=c.shops[e.s]; if(s){ const x=s.stock.find(y=>y.id===e.i); if(x&&--x.q<=0) s.stock=s.stock.filter(y=>y!==x); } }
    else if(e.k==="rinuncia"){ const pen=parseN(res,/penale di (\d+) monete/)||0; c.ord=c.ord.filter(x=>!(x.st==="open"&&x.shop===e.s&&x.item===e.i)); if(pen>0) upsertOrd({id:"ld_"+e.id,shop:e.s,item:"",st:"debt",price:0,dep:0,exp:0,debt:pen}); }
    else if(e.k==="salda"){ g=e.a; let left=g; c.ord.filter(x=>x.st==="debt"&&(!e.s||x.shop===e.s)).forEach(x=>{ const d=Math.min(x.debt,left); x.debt-=d; left-=d; }); c.ord=c.ord.filter(x=>x.st!=="debt"||x.debt>0); }
  }
  const have=hero?Math.max(0,hero.gold|0):0, paid=Math.min(g,have);
  if(hero&&paid>0) hero.gold=have-paid;
  w.tx[e.id]={k:e.k,g:paid,t:now(),ok:row.status==="applied"?1:0};
  if(grant&&host.grant){ try{ host.grant({id:grant.id,item:ITEM[grant.id],shop:grant.shop,shopName}); }catch(x){} }
  w.q=w.q.filter(x=>x.id!==e.id); pruneTx(w);
  const txt=fixMsg(row.status==="applied"?(res||"Fatto."):(res||"La bottega non ha potuto eseguire la richiesta."));
  logIt(w,txt); setNote(txt); save(); persist();
  loadOrders().then(()=>notify()).catch(()=>{});
}
function upsertOrd(o){ const c=cache(); c.ord=c.ord.filter(x=>x.id!==o.id); c.ord.push(o); }

/* ---------- avvio ---------- */
function boot(){
  if(booted) return; booted=true;
  try{ if(G.addEventListener) G.addEventListener("online",()=>{ nextTry=0; refresh({force:true}).then(()=>flush()).catch(()=>{}); }); }catch(e){}
  refresh().then(()=>flush()).catch(()=>{});
}
function setEnabled(b){ try{ ls()&&ls().setItem(ONK,b?"1":"0"); }catch(e){} nextTry=0; notify(); if(b) refresh({force:true}).then(()=>flush()).catch(()=>{}); }
function reset(){ const s=cache().sess; mem=blank(); mem.sess=s; lastErr=null; unsupported=""; fails=0; nextTry=0; save(); notify(); }
function _drop(){ mem=null; busy=null; flushing=null; lastErr=null; unsupported=""; fails=0; nextTry=0; booted=false; note=null; listeners=[]; }
Object.assign(W,{spanDays,fixMsg,errIt,groupEvents,bind,enabled,setEnabled,status,refresh,flush,subscribe,boot,reset,shops,shop,agent,events,whileAway,ackAway,orders,debt,act,closedLeft,fmtLeft,lastNote,clearNote,usable,_drop,_cache:cache});
return W;
})();
if(typeof module!=="undefined") module.exports=MRTAC_WORLD;
/*TAC_WORLD_END*/

/* =====================  UI + integrazione: Battaglia Tattica  ===================== */
/* =====================  SFX sintetizzati (WebAudio, nessun file, nessuna musica)  ===================== */
var MRTAC_SFX=(function(){
"use strict";
let ctx=null, master=null, nbuf=null, last={};
function cfg(){ const r=(typeof STATE!=="undefined"&&STATE&&STATE.rpg)||{}, t=r.tfx||{}; return {on:r.sfxOn!==false&&t.sfx!==false, vol:(typeof t.vol==="number"?Math.max(0,Math.min(1,t.vol)):0.7)}; }
/* il contesto audio nasce SOLO dentro un gesto dell'utente */
function unlock(){
  try{
    if(!ctx){ const AC=window.AudioContext||window.webkitAudioContext; if(!AC) return false; ctx=new AC();
      const comp=ctx.createDynamicsCompressor(); master=ctx.createGain(); master.connect(comp); comp.connect(ctx.destination);
      const n=ctx.sampleRate>>1; nbuf=ctx.createBuffer(1,n,ctx.sampleRate); const d=nbuf.getChannelData(0); let s=12345; for(let i=0;i<n;i++){ s=(s*1664525+1013904223)>>>0; d[i]=(s/2147483648)-1; } }
    if(ctx.state==="suspended") ctx.resume();
    return true;
  }catch(e){ return false; }
}
function ready(){ return !!ctx&&ctx.state==="running"; }
function tone(f0,f1,dur,o){ o=o||{}; const t=ctx.currentTime+(o.d||0), os=ctx.createOscillator(); os.type=o.type||"sine"; os.frequency.setValueAtTime(f0,t); if(f1&&f1!==f0) os.frequency.exponentialRampToValueAtTime(Math.max(20,f1),t+dur);
  const g=ctx.createGain(), v=o.v||0.25; g.gain.setValueAtTime(0.0001,t); g.gain.exponentialRampToValueAtTime(v,t+(o.a||0.004)); g.gain.exponentialRampToValueAtTime(0.0001,t+dur);
  let n=os; if(o.lp){ const f=ctx.createBiquadFilter(); f.type="lowpass"; f.frequency.value=o.lp; n.connect(f); n=f; } if(o.hp){ const f=ctx.createBiquadFilter(); f.type="highpass"; f.frequency.value=o.hp; n.connect(f); n=f; }
  n.connect(g); g.connect(master); os.start(t); os.stop(t+dur+0.05); }
function noise(dur,o){ o=o||{}; const t=ctx.currentTime+(o.d||0), src=ctx.createBufferSource(); src.buffer=nbuf; src.loop=true; const f=ctx.createBiquadFilter(); f.type=o.ft||"bandpass"; f.frequency.setValueAtTime(o.f0||1200,t); if(o.f1) f.frequency.exponentialRampToValueAtTime(Math.max(40,o.f1),t+dur); f.Q.value=o.q||1;
  const g=ctx.createGain(), v=o.v||0.2; g.gain.setValueAtTime(0.0001,t); g.gain.exponentialRampToValueAtTime(v,t+(o.a||0.004)); g.gain.exponentialRampToValueAtTime(0.0001,t+dur); src.connect(f); f.connect(g); g.connect(master); src.start(t,Math.random()*0.4); src.stop(t+dur+0.05); }
const N=(f,d,v)=>tone(f,f,d,{v:v||0.2,type:"triangle",a:0.01});
const SND={
  ui(){ tone(1100,800,0.04,{v:0.12}); },
  ok(){ tone(520,1040,0.15,{v:0.18,a:0.005}); },
  cancel(){ tone(500,300,0.12,{v:0.14,type:"triangle"}); },
  step(){ noise(0.1,{ft:"lowpass",f0:500,v:0.22}); tone(100,55,0.1,{v:0.18}); },
  swing(){ noise(0.16,{ft:"bandpass",f0:600,f1:2400,q:2,v:0.12}); },
  hit(){ tone(750,110,0.18,{type:"sawtooth",v:0.2,lp:2600}); noise(0.12,{ft:"bandpass",f0:1800,v:0.2}); tone(90,50,0.16,{v:0.28}); },
  crit(){ tone(1100,90,0.32,{type:"sawtooth",v:0.24,lp:3000}); tone(180,60,0.3,{type:"square",v:0.12,lp:900}); noise(0.2,{ft:"bandpass",f0:2200,v:0.24}); tone(70,40,0.3,{v:0.34}); },
  miss(){ tone(650,180,0.19,{type:"triangle",v:0.12,hp:500}); noise(0.17,{ft:"bandpass",f0:1200,f1:500,q:1.4,v:0.1}); },
  arrow(){ tone(1200,350,0.15,{type:"triangle",v:0.13}); noise(0.1,{ft:"highpass",f0:3000,v:0.07}); },
  cast_fisico(){ tone(300,600,0.16,{type:"triangle",v:0.12}); },
  cast_fiamma(){ noise(0.35,{ft:"lowpass",f0:900,f1:300,v:0.26}); tone(180,70,0.35,{type:"sawtooth",v:0.14,lp:700}); },
  cast_gelo(){ tone(1800,650,0.42,{v:0.12,hp:700}); tone(900,900,0.3,{type:"triangle",v:0.08,d:0.04}); tone(2400,1500,0.2,{v:0.06,d:0.1}); },
  cast_fulmine(){ tone(1400,100,0.24,{type:"square",v:0.12,lp:3500}); noise(0.24,{ft:"highpass",f0:1500,f1:5000,v:0.28}); tone(60,35,0.3,{v:0.3,d:0.04}); },
  cast_marea(){ noise(0.4,{ft:"bandpass",f0:400,f1:1300,q:2,v:0.18}); tone(300,520,0.35,{v:0.1}); },
  cast_radice(){ noise(0.35,{ft:"lowpass",f0:500,f1:900,v:0.2}); tone(110,160,0.3,{type:"triangle",v:0.16}); },
  cast_ombra(){ tone(420,110,0.5,{type:"sawtooth",v:0.12,lp:900}); noise(0.4,{ft:"lowpass",f0:700,f1:200,v:0.16}); },
  cast_morte(){ tone(300,70,0.55,{type:"sawtooth",v:0.12,lp:800}); noise(0.4,{ft:"lowpass",f0:600,f1:150,v:0.14}); },
  cast_luce(){ tone(660,990,0.3,{v:0.14}); tone(990,1320,0.3,{v:0.1,d:0.07}); tone(1320,1760,0.25,{v:0.07,d:0.14}); },
  heal(){ tone(440,880,0.28,{v:0.14,a:0.04}); tone(880,660,0.3,{v:0.12,d:0.2,a:0.04}); tone(1320,1320,0.2,{v:0.05,d:0.1}); },
  buff(){ tone(330,990,0.38,{type:"triangle",v:0.14,a:0.035}); tone(660,1320,0.3,{v:0.06,d:0.08}); },
  debuff(){ tone(520,200,0.3,{type:"triangle",v:0.14}); tone(260,150,0.25,{type:"square",v:0.05,lp:700,d:0.05}); },
  ko(){ tone(220,35,0.48,{type:"sawtooth",v:0.24,lp:600}); noise(0.3,{ft:"lowpass",f0:500,f1:120,v:0.22}); tone(70,40,0.4,{v:0.3,d:0.06}); },
  trap(){ tone(900,120,0.22,{type:"square",v:0.12,lp:2500}); noise(0.18,{ft:"bandpass",f0:2500,v:0.25}); },
  boom(){ noise(0.5,{ft:"lowpass",f0:1400,f1:120,v:0.4}); tone(110,32,0.5,{v:0.4}); },
  turn(){ N(440,0.1,0.14); setTimeout(()=>{ if(ready()) N(660,0.1,0.14); },100); setTimeout(()=>{ if(ready()) N(880,0.16,0.14); },200); },
  tp(){ tone(300,1200,0.2,{type:"sine",v:0.12}); noise(0.2,{ft:"bandpass",f0:800,f1:3000,q:2,v:0.1}); },
  revive(){ tone(392,784,0.4,{v:0.14,a:0.05}); tone(784,1175,0.4,{v:0.1,d:0.15}); },
  summon(){ tone(200,500,0.4,{type:"sawtooth",v:0.1,lp:900}); noise(0.35,{ft:"bandpass",f0:500,f1:1500,q:3,v:0.12}); },
  phase(){ tone(130,50,0.9,{type:"sawtooth",v:0.26,lp:500}); noise(0.7,{ft:"lowpass",f0:500,f1:100,v:0.3}); tone(65,40,0.9,{v:0.3}); },
  victory(){ [523,659,784,1047].forEach((f,i)=>tone(f,f,i===3?0.5:0.22,{type:"triangle",v:0.2,d:i*0.17,a:0.02})); tone(523,523,0.9,{v:0.08,d:0.5}); },
  defeat(){ [440,330,220,147].forEach((f,i)=>tone(f,f*0.97,i===3?0.7:0.3,{type:"triangle",v:0.2,d:i*0.26,a:0.02})); }
};
function play(name){
  try{
    const c=cfg(); if(!c.on||!ctx||!ready()) return false; const f=SND[name]; if(!f) return false;
    const t=performance.now(); if(last[name]&&t-last[name]<(name==="hit"||name==="crit"?45:30)) return false; last[name]=t;
    master.gain.value=0.22*c.vol*2.2; f(); return true;
  }catch(e){ return false; }
}
/* musica a 8-bit procedurale (opzionale, spenta di default, nasce solo dopo un gesto dell'utente) */
let mTmr=0, mStep=0, mNext=0, mGain=null;
const SCALE=[0,2,3,5,7,8,10], PROG=[[57,0],[53,0],[48,0],[55,0]];
function mnote(m,t,d,type,v){ const os=ctx.createOscillator(); os.type=type; os.frequency.value=440*Math.pow(2,(m-69)/12); const g=ctx.createGain(); g.gain.setValueAtTime(0.0001,t); g.gain.exponentialRampToValueAtTime(v,t+0.01); g.gain.exponentialRampToValueAtTime(0.0001,t+d); os.connect(g); g.connect(mGain); os.start(t); os.stop(t+d+0.05); }
function mtick(){ if(!ctx||ctx.state!=="running"||!mGain){ return; } const sp=0.19; while(mNext<ctx.currentTime+0.35){ const bar=(mStep>>4)&3, st=mStep&15, root=PROG[bar][0]; const rn=[0,4,7,12];
    if(st%4===0) mnote(root-12,mNext,sp*3.5,"triangle",0.5);
    if(st%2===0) mnote(root+[0,7,12,7][(st>>1)&3]+(bar===1?0:0),mNext,sp*1.6,"square",0.09);
    const h=((mStep*2654435761)>>>0)%100; if(st%4===2||h<22){ const deg=SCALE[((mStep>>1)+bar*2+(h%3))%7]; mnote(root+12+deg,mNext,sp*2,"triangle",0.16); }
    mNext+=sp; mStep++; } }
function music(on){ try{ if(!on){ if(mTmr){ clearInterval(mTmr); mTmr=0; } if(mGain){ try{ mGain.gain.value=0; }catch(e){} } return; } if(!ctx||ctx.state!=="running") return; const c=cfg(); const t=(STATE.rpg&&STATE.rpg.tfx)||{}; if(!c.on||t.music!==true) return;
  if(!mGain){ mGain=ctx.createGain(); mGain.connect(ctx.destination); } mGain.gain.value=0.045*(c.vol*1.4+0.1); if(mTmr) return; mNext=ctx.currentTime+0.05; mStep=0; mTmr=setInterval(mtick,120); }catch(e){} }
return {play,music,unlock,ready,has(){ return !!ctx; },names:Object.keys(SND),cfg,level(){ return master?master.gain.value:null; }};
})();

var MRTAC=(function(){
"use strict";
const C=MRTAC_CORE, R0=MRTAC_R, DIRN=["N","E","S","O"], DIRARW=["↗","↘","↙","↖"], DIRDXY=[[1,-1],[1,1],[-1,1],[-1,-1]];
let M=null;                         // battaglia attiva (controller)
const CSS=`
.tac-root{position:fixed;inset:0;z-index:600;background:#070504;color:#e9dcc2;display:grid;grid-template-columns:minmax(0,1fr);grid-template-rows:48px 54px minmax(0,1fr) auto auto;font-family:"Work Sans",system-ui,sans-serif;font-size:14px;overscroll-behavior:none;touch-action:manipulation;-webkit-user-select:none;user-select:none;padding-top:env(safe-area-inset-top,0);padding-bottom:env(safe-area-inset-bottom,0);box-sizing:border-box}
.tac-root *{box-sizing:border-box}
.view:has(>.tac-root){animation:none!important;transform:none!important}
.tac-top{display:flex;align-items:center;gap:6px;padding:0 6px;background:linear-gradient(#1a0f0b,#0e0807);border-bottom:2px solid #8a6638;min-height:48px}
.tac-top h2{flex:1;margin:0;font:700 15px/1.15 Cinzel,serif;color:#e0b46a;white-space:nowrap;overflow:hidden;text-overflow:ellipsis}
.tac-top small{display:block;font:500 11px "Work Sans",sans-serif;color:#b8a888;letter-spacing:0}
.tac-ib{min-width:44px;height:44px;border:2px solid #8a6638;background:#1a100c;color:#e9dcc2;font:600 15px "Work Sans",sans-serif;border-radius:3px;cursor:pointer;padding:0 8px}
.tac-ib:active,.tac-btn:active{transform:translateY(1px);filter:brightness(1.25)}
.tac-ct{display:flex;align-items:center;gap:4px;padding:4px 6px;background:#0d0807;border-bottom:1px solid #3a1c14;overflow:hidden}
.tac-ctu{color:#e9dcc2;font-family:inherit;position:relative;width:44px;height:44px;flex:0 0 44px;border:2px solid #8a6638;background:#120a08;border-radius:2px;overflow:hidden;cursor:pointer;padding:0}
.tac-ctu.e{border-color:#a8321f}.tac-ctu.first{width:48px;height:48px;flex-basis:48px;box-shadow:0 0 0 2px #ffd36a;z-index:2}
.tac-ctu canvas{width:100%;height:100%;image-rendering:auto;display:block}
.tac-ctu i{position:absolute;left:0;bottom:0;height:3px;background:#7fd06a}
.tac-ctu b{position:absolute;right:1px;top:0;font:700 10px "Work Sans";color:#D9BC7E;text-shadow:0 0 2px #000,0 0 3px #000;background:rgba(9,10,13,.72);padding:0 3px;border-radius:0 0 0 4px}
.tac-stage{position:relative;min-height:0;overflow:hidden;background:#070504;touch-action:none}
.tac-stage canvas{position:absolute}
.tac-ov{pointer-events:none}
.tac-float{position:absolute;right:6px;top:6px;display:flex;flex-direction:column;gap:6px;z-index:3}.tac-float .tac-ib{background:rgba(26,16,12,.82);width:44px;padding:0}.tac-float .tac-ib[aria-pressed="true"]{border-color:#ffd36a;box-shadow:0 0 0 1px #ffd36a}
.tac-info{padding:6px 8px;background:linear-gradient(#150c09,#0c0706);border-top:2px solid #8a6638;min-height:64px;display:flex;gap:8px;align-items:center}
.tac-pt{width:44px;height:44px;flex:0 0 44px;border:2px solid #8a6638;background:#120a08;image-rendering:pixelated}
.tac-pt canvas{width:100%;height:100%;image-rendering:auto;display:block}
.tac-ii{flex:1;min-width:0;line-height:1.25}
.tac-ii .n{font:700 14px Cinzel,serif;color:#e9dcc2;white-space:nowrap;overflow:hidden;text-overflow:ellipsis}
.tac-ii .s{font-size:12px;color:#b8a888}
.tac-bar{height:9px;background:#2a130e;border:1px solid #000;margin-top:3px;position:relative;overflow:hidden}
.tac-bar i{position:absolute;left:0;top:0;bottom:0;background:#7fd06a}.tac-bar u{position:absolute;top:0;bottom:0;background:rgba(255,80,50,.75)}
.tac-prev{font-size:12.5px;color:#e9dcc2}
.tac-prev .big{font:700 15px "Work Sans",sans-serif;color:#ffd36a}
.tac-prev .tag{display:inline-block;margin:1px 3px 0 0;padding:0 5px;border:1px solid #8a6638;border-radius:2px;font-size:11px;color:#e9dcc2;background:#2a160f}
.tac-prev .tag.g{color:#9be8a8;border-color:#3d7a4a}.tac-prev .tag.r{color:#ff9a86;border-color:#a8321f}
.tac-cmd{display:grid;grid-template-columns:repeat(4,1fr);gap:6px;padding:6px 8px 8px;background:#0c0706}
.tac-btn{min-height:56px;border:2px solid #8a6638;border-radius:3px;background:linear-gradient(#3a1710,#220d09);color:#f1e4c6;font:700 14px Cinzel,serif;letter-spacing:.03em;cursor:pointer;padding:4px 6px;box-shadow:inset 0 0 0 1px #000,inset 0 1px 0 #b98a52}
.tac-btn[disabled]{opacity:.38;cursor:default;filter:grayscale(.6)}
.tac-btn.ok{background:linear-gradient(#a8421f,#6a2410);border-color:#e0b46a;grid-column:span 2}
.tac-btn.cx{background:linear-gradient(#2a2420,#171210)}
.tac-btn.on{outline:3px solid #ffd36a;outline-offset:-5px}
.tac-btn span{display:block;font:500 11px "Work Sans",sans-serif;color:#d8c8a0;letter-spacing:0}
.tac-msg{grid-column:1/-1;text-align:center;font-size:12.5px;color:#d8c8a0;min-height:18px;line-height:1.3}
.tac-modal{position:absolute;inset:0;background:rgba(5,3,2,.86);display:flex;align-items:center;justify-content:center;z-index:20;padding:12px}
.tac-card{width:min(440px,100%);max-height:100%;overflow:auto;background:#150c09;border:3px double #b98a52;border-radius:3px;padding:12px 14px;color:#e9dcc2}
.tac-card h3{margin:0 0 8px;font:700 17px Cinzel,serif;color:#e0b46a}
.tac-card table{width:100%;border-collapse:collapse;font-size:13px}.tac-card td{padding:3px 4px;border-bottom:1px solid #2e1a12}.tac-card td:last-child{text-align:right;font-weight:600}
.tac-card .row{display:flex;gap:6px;flex-wrap:wrap;margin-top:10px}.tac-card .row .tac-btn{flex:1;min-width:120px}
.tac-card p{margin:6px 0;line-height:1.4;font-size:13px;color:#d8c8a0}
.tac-left,.tac-right{display:none}
@media (min-width:900px){
 .tac-root{grid-template-columns:230px minmax(0,1fr) 320px;grid-template-rows:48px minmax(0,1fr) auto;grid-template-areas:"top top top" "left stage right" "left cmd right"}
 .tac-top{grid-area:top}.tac-stage{grid-area:stage}.tac-cmd{grid-area:cmd}
 .tac-ct{display:none}.tac-info{display:none}
 .tac-left{display:flex;grid-area:left;flex-direction:column;gap:4px;padding:8px;background:#0d0807;border-right:2px solid #8a6638;overflow:auto}
 .tac-right{display:flex;grid-area:right;flex-direction:column;gap:8px;padding:8px;background:#0d0807;border-left:2px solid #8a6638;overflow:auto}
 .tac-left .tac-ctu{width:100%;height:46px;flex-basis:46px;display:flex;align-items:center;gap:8px;padding:2px 6px 2px 2px}
 .tac-left .tac-ctu canvas{width:40px;height:40px;flex:0 0 40px}.tac-left .tac-ctu span{font-size:12.5px;white-space:nowrap;overflow:hidden;text-overflow:ellipsis;text-align:left}
 .tac-left .tac-ctu.first{width:100%;height:50px}
 .tac-right .tac-info{display:flex;border:2px solid #8a6638;border-radius:3px}
 .tac-log{font-size:12px;color:#b8a888;line-height:1.5;overflow:auto;flex:1;border-top:1px solid #3a1c14;padding-top:6px}
}
@media (max-height:520px) and (orientation:landscape){
 .tac-root{grid-template-columns:minmax(0,1fr) 270px;grid-template-rows:44px minmax(0,1fr);grid-template-areas:"top top" "stage side"}
 .tac-ct{display:none}.tac-info{display:none}
 .tac-top{grid-area:top;min-height:44px}.tac-stage{grid-area:stage}
 .tac-right{display:flex;grid-area:side;flex-direction:column;gap:6px;padding:6px;background:#0d0807;border-left:2px solid #8a6638;overflow:auto}
 .tac-right .tac-info{display:flex;border:2px solid #8a6638}.tac-cmd{grid-area:auto;display:grid;padding:0}
 .tac-btn{min-height:46px;font-size:13px}
}
.tac-toast{position:absolute;left:50%;top:10px;transform:translateX(-50%);background:rgba(20,10,8,.95);border:2px solid #b98a52;color:#f1e4c6;padding:6px 12px;border-radius:3px;font-size:13px;z-index:15;max-width:90%;text-align:center;pointer-events:none}
.tac-cmd{grid-template-columns:repeat(5,minmax(0,1fr));gap:5px;padding:6px 6px 8px}
.tac-cmd .tac-btn{font-size:12.5px;letter-spacing:0;padding:3px 1px;min-height:56px}
.tac-cmd .tac-btn span{font-size:10px;line-height:1.15;margin-top:1px}
.tac-btn.ok{grid-column:span 3}
.tac-btn.cx.wide{grid-column:span 2}
.tac-vol{margin:10px 0 0;display:flex;flex-direction:column;gap:2px;font-size:13px;color:#d8c8a0}.tac-vol input{width:100%;height:44px;accent-color:#e0b46a}
.tac-msg b{color:#ffd36a}
.tac-res{display:flex;gap:10px;font:600 13px "Work Sans",sans-serif;margin-top:2px}
.tac-res .pm{color:#8fb8ff}.tac-res .pt{color:#ffd36a}
.tac-chips{display:flex;flex-wrap:wrap;gap:3px;margin-top:3px}
.tac-chip{font:600 11px/16px "Work Sans",sans-serif;padding:0 6px;border:1px solid #a8321f;color:#ffb0a0;border-radius:8px;background:#2a0f0c}
.tac-chip.g{border-color:#3d7a4a;color:#9be8a8;background:#0f2415}
.tac-sks{grid-column:1/-1;display:flex;flex-direction:column;gap:5px;max-height:calc(100dvh - 220px);max-height:min(46vh,calc(100dvh - 220px));overflow-y:auto;overscroll-behavior:contain;-webkit-overflow-scrolling:touch}
.tac-sk{display:grid;grid-template-columns:minmax(0,1fr) auto;gap:1px 8px;align-items:center;text-align:left;min-height:56px;padding:5px 9px;border:2px solid #8a6638;border-radius:3px;background:linear-gradient(#3a1710,#220d09);color:#f1e4c6;font:600 13.5px "Work Sans",sans-serif;cursor:pointer;width:100%}
.tac-sk b{font:700 14px Cinzel,serif;color:#f1e4c6}
.tac-sk .c{font:700 12px "Work Sans",sans-serif;color:#ffd36a;text-align:right;white-space:nowrap}
.tac-sk .d{grid-column:1/-1;font:500 12.5px/1.3 "Work Sans",sans-serif;color:#d8c8a0}
.tac-sk .w{grid-column:1/-1;font:600 11.5px "Work Sans",sans-serif;color:#ff9a86}
.tac-q{width:100%;box-sizing:border-box;margin:0 0 6px;padding:8px 10px;font:500 14px "Work Sans",sans-serif;background:#1c150d;color:#f1e7d4;border:1px solid #5a3a1a;border-radius:6px}.tw-map{width:100%;max-height:340px;background:#14100b;border:1px solid #5a3a1a;border-radius:8px;margin:6px 0}.tb-story{margin:10px 0;padding:8px 10px;border-left:3px solid #e8b84a;background:rgba(232,184,74,.08)}.tb-story p{margin:4px 0}.tb-hook{font-style:italic;color:#e8b84a}.tb-line{font-size:15px;line-height:1.45;min-height:70px}.tac-grp{font:700 11px "Work Sans",sans-serif;letter-spacing:.08em;text-transform:uppercase;color:#e8b84a;padding:6px 4px 2px;border-bottom:1px solid #5a3a1a;position:sticky;top:0;background:#1a0b08;z-index:1}
.tac-sk[disabled]{opacity:.5;cursor:default;filter:grayscale(.5)}
.tac-sk .k{font:700 10px "Work Sans";color:#9bd0ff;margin-left:6px;border:1px solid #3d5a7a;border-radius:3px;padding:0 4px}
.tac-tabs{display:flex;gap:4px;margin:0 0 8px}
.tac-tab{flex:1;min-height:44px;border:2px solid #8a6638;border-radius:3px;background:#1a100c;color:#d8c8a0;font:700 12.5px "Work Sans",sans-serif;cursor:pointer;padding:0 2px}
.tac-tab.on{background:linear-gradient(#a8421f,#6a2410);color:#fff;border-color:#e0b46a}

.tb-btn{min-height:48px;border:2px solid #8a6638;border-radius:3px;background:linear-gradient(#a8421f,#6a2410);color:#f1e4c6;font:700 14px Cinzel,serif;cursor:pointer;padding:4px 12px;flex:1}
.tb-btn.cx{background:linear-gradient(#2a2420,#171210)}
.tb-btn[disabled]{opacity:.4;cursor:default}.tb-btn.sm{min-height:44px;font-size:13px;padding:4px 8px}.tb-row.wrap{flex-wrap:wrap}
.tb-wrap{margin:8px 0 14px;color:#e9dcc2}
.tb-rank{border:2px solid #8a6638;background:#150c09;border-radius:3px;padding:8px 10px;margin-bottom:8px}
.tb-rt{display:flex;justify-content:space-between;gap:8px;flex-wrap:wrap;font:700 15px Cinzel,serif;color:#e0b46a}.tb-rt span{font:600 12.5px "Work Sans",sans-serif;color:#d8c8a0}
.tb-bar{height:10px;background:#2a1a12;border:1px solid #6a4a2a;margin:6px 0 3px}.tb-bar i{display:block;height:100%;background:linear-gradient(#e0b46a,#a8741f)}
.tb-rank small,.tb-note{color:#b8a888;font-size:12px}
.tb-card{position:relative;display:flex;gap:10px;width:100%;min-height:84px;text-align:left;border:2px solid #8a6638;background:linear-gradient(#1a0f0b,#120a08);color:#e9dcc2;border-radius:3px;padding:8px;margin-bottom:8px;cursor:pointer;font-family:"Work Sans",sans-serif}
.tb-card.lock{opacity:.55;filter:grayscale(.6)}
.tb-th{flex:0 0 auto;max-width:112px;max-height:112px;width:auto;height:auto;align-self:center;border:2px solid #3a2a1a;image-rendering:pixelated}
.tb-body{display:flex;flex-direction:column;gap:3px;min-width:0;flex:1}
.tb-t{font:700 15px Cinzel,serif;color:#e0b46a}.tb-cl{font-size:12px;color:#b8a888}
.tb-chips{display:flex;flex-wrap:wrap;gap:4px}.tb-chips i{font-style:normal;font-size:11.5px;border:1px solid #6a4a2a;background:#241510;padding:2px 6px;border-radius:10px;color:#d8c8a0}
.tb-rw{font-size:12.5px;color:#f1e4c6;font-weight:600}
.tb-med{display:inline-flex;align-items:center;justify-content:center;width:34px;height:34px;border:3px double;border-radius:50%;font:700 17px Cinzel,serif;background:#150c09;flex:0 0 auto;align-self:flex-start}
.tb-med.big{width:64px;height:64px;font-size:34px}
.tb-modal{position:fixed;inset:0;background:rgba(5,3,2,.86);display:flex;align-items:center;justify-content:center;z-index:9999;padding:12px}
.tb-brief{width:min(460px,100%);max-height:100%;overflow:auto;background:#150c09;border:3px double #b98a52;border-radius:3px;padding:12px 14px;color:#e9dcc2}
.tb-brief h3{margin:0 0 4px;font:700 18px Cinzel,serif;color:#e0b46a}.tb-brief p{margin:6px 0;line-height:1.42;font-size:13.5px}.tb-tip{color:#9bd0ff}
.tb-row{display:flex;gap:8px;margin-top:10px}
.tb-sum{margin:8px 0;border:2px solid #8a6638;background:#150c09;border-radius:3px;padding:8px 10px;color:#e9dcc2}
.tb-sum table{width:100%;border-collapse:collapse;font-size:13.5px}.tb-sum td{padding:5px 3px;border-bottom:1px solid #2e1a12}.tb-sum td:first-child{text-align:left}.tb-sum td:last-child{text-align:right;font-weight:600}
.tb-gr{display:flex;align-items:center;gap:12px;font:700 17px Cinzel,serif;color:#e0b46a;margin-bottom:6px}
.tb-up{margin-top:8px;padding:8px;text-align:center;border:1px solid #ffd860;color:#ffd860;font:700 14px Cinzel,serif}
.tac-sk .w.seal{color:#ffd860}.tac-sk.seal{border-color:#b98a52}
.tac-dep{grid-column:1/-1;font-size:13px;line-height:1.35;color:#d8c8a0;padding:2px 4px}
.tac-ib.law{position:relative}.tac-ib .bd{position:absolute;right:-4px;top:-4px;min-width:18px;height:18px;border-radius:9px;background:#c84b4b;color:#fff;font:700 11px "Work Sans";line-height:18px;text-align:center}

.tac-card ul{margin:4px 0;padding:0;list-style:none}.tac-card li{padding:5px 0;border-bottom:1px solid #2e1a12;font-size:13px;line-height:1.35}
.tac-card li b{color:#e0b46a}.tac-card li small{display:block;color:#b8a888;font-size:11.5px}
.tac-prev .row2{display:block;margin-top:2px}
.tac-co{position:relative;min-height:100%;color:#e9dcc2;font-family:"Work Sans",system-ui,sans-serif}
.tac-co h3{font:700 17px Cinzel,serif;color:#e0b46a;margin:10px 0 6px}
.tac-co .card{border:2px solid #8a6638;background:linear-gradient(#1a0f0b,#120a08);border-radius:3px;padding:10px;margin-bottom:8px}
.tac-co .head{display:flex;gap:10px;align-items:center}
.tac-co .head .tac-co-art{width:44px;height:44px;flex:0 0 44px;border:2px solid #8a6638;border-radius:8px;overflow:hidden;background:#120a08}
.tac-co .head canvas{width:44px;height:44px;image-rendering:auto;border:2px solid #8a6638;background:#120a08;flex:0 0 44px}
.tac-co .head .t{flex:1;min-width:0}.tac-co .head .n{font:700 15px Cinzel,serif}.tac-co .head .s{font-size:12px;color:#b8a888}
.tac-co .acts{display:flex;gap:6px;flex-wrap:wrap;margin-top:8px}
.tac-co .b{flex:1;min-width:92px;min-height:44px;border:2px solid #8a6638;border-radius:3px;background:linear-gradient(#3a1710,#220d09);color:#f1e4c6;font:700 13px "Work Sans",sans-serif;cursor:pointer;padding:4px 8px}
.tac-co .b[disabled]{opacity:.4;cursor:default}.tac-co .b.on{outline:3px solid #ffd36a;outline-offset:-5px}.tac-co .b.g{background:linear-gradient(#1f4a2a,#12301a);border-color:#6ac07a}
.tac-co .sl{display:flex;gap:6px;flex-wrap:wrap;margin-top:6px}
.tac-co .sl .b{text-align:left;font-weight:600;font-size:12.5px;min-width:30%}
.tac-co .sl .b small{display:block;color:#d8c8a0;font-weight:500;font-size:11px}
.tac-co .jobs{display:grid;grid-template-columns:repeat(auto-fill,minmax(150px,1fr));gap:6px}
.tac-co .muted{color:#b8a888;font-size:12.5px}
.tac-co .bar{height:7px;background:#2a130e;border:1px solid #000;margin-top:4px}.tac-co .bar i{display:block;height:100%;background:#7fd06a}
.tac-co .bar.x i{background:#6aa0e8}
.tac-tabs{flex-wrap:wrap}.tac-tab{flex:1 1 30%}
.tac-co .tg{font:700 10px "Work Sans";color:#9bd0ff;border:1px solid #3d5a7a;border-radius:3px;padding:0 4px;margin-left:4px;vertical-align:middle}
.tac-co .eqh{display:flex;flex-direction:column;gap:1px}.tac-co .eqh .sn{font:700 11px "Work Sans";letter-spacing:.06em;text-transform:uppercase;color:#b8a888}
.tac-co .tps{margin-top:6px;display:flex;flex-direction:column;gap:5px}
.tac-co .tp{border-left:3px solid #6aa0e8;padding:2px 0 2px 8px;font-size:12.5px;line-height:1.35}.tac-co .tp.ok{border-left-color:#6ac07a;opacity:.8}
.tac-co .tp .c{font:700 11.5px "Work Sans";color:#ffd36a;margin-left:4px}.tac-co .tp .d{color:#d8c8a0;font-size:12px}
.tac-sk .w2{grid-column:1/-1;display:flex;flex-direction:column;gap:5px;margin-top:2px}
@media(min-width:900px){.tac-co .cols{display:grid;grid-template-columns:1fr 1fr;gap:8px}}
.tac-co .card::before,.tac-co .card::after{display:none!important}
.tac-co .pickw{margin:0 0 6px}.tac-co .pickn{font:700 12px "Work Sans";letter-spacing:.05em;color:#b8a888;margin-bottom:4px}
.tac-co .chips{display:flex;gap:6px;overflow-x:auto;padding:2px 0 6px;scrollbar-width:none;-webkit-overflow-scrolling:touch;scroll-snap-type:x proximity}.tac-co .chips::-webkit-scrollbar{display:none}
.tac-co .chips .b{flex:0 0 auto;min-width:108px;min-height:48px;display:flex;align-items:center;gap:6px;padding:4px 10px;text-align:left;scroll-snap-align:start}
.tac-co .chips .b span{display:flex;flex-direction:column;font-size:13px;line-height:1.15}.tac-co .chips .b small{font:500 11px "Work Sans";color:#d8c8a0}
.tac-co .chips .b.on{outline:0;border-color:#ffd36a;box-shadow:inset 0 0 0 2px #ffd36a}
.tac-co .sg{display:grid;grid-template-columns:repeat(4,1fr);gap:6px;text-align:center;margin-bottom:6px}.tac-co .sg b{display:block;font:700 20px Cinzel,serif;color:#ffd36a}.tac-co .sg span{font:600 11px/1.15 "Work Sans";color:#d8c8a0}
.tac-co .tr{display:flex;flex-wrap:wrap;align-items:center;gap:4px 6px}.tac-co .pa{margin-left:auto;font:700 14px "Work Sans";color:#ffd36a}
.tac-co .bd{font:700 11px "Work Sans";border-radius:3px;padding:1px 6px;margin-left:auto;border:1px solid}.tac-co .bd.new{color:#9be8a8;border-color:#3d7a4a;background:#0f2415}.tac-co .bd.run{color:#ffd36a;border-color:#8a6638;background:#2a1c0c}.tac-co .bd.ok{color:#b8a888;border-color:#5a4a38}
.tac-co .tb{height:6px;background:#2a130e;border:1px solid #000;margin-top:4px}.tac-co .tb i{display:block;height:100%;background:#e0b46a}
.tac-co details>summary{cursor:pointer;min-height:44px;display:flex;align-items:center;font:700 13px "Work Sans";color:#9bd0ff;list-style:none}.tac-co details>summary::-webkit-details-marker{display:none}
.tac-co details>summary::before{content:"▸ ";margin-right:4px}.tac-co details[open]>summary::before{content:"▾ "}
.tac-co details.acc{border:2px solid #8a6638;background:#120a08;padding:0 10px;margin-bottom:8px}.tac-co details.acc>summary{font:700 15px Cinzel,serif;color:#e0b46a}
.tac-co .jr{padding:6px 0;border-top:1px solid #2e1a12}
.tac-co .tp .d,.tac-co .card>details .d{display:block;color:#d8c8a0;font-size:13px;line-height:1.4;padding-bottom:8px}
.tac-co .sg span{display:block;line-height:1.15;margin-top:2px}.tac-co details>summary{line-height:1.2}

.tac-act{display:flex;gap:5px;margin-top:3px}
.tac-act span{font:700 11px/16px "Work Sans",sans-serif;padding:0 7px;border-radius:4px}
.tac-act .rd{background:#244632;color:#91d4a5}
.tac-act .sp{background:#393431;color:#898078;text-decoration:line-through}

/* v1.178 skin design system */
.tac-root{background:#090A0D;font-family:Manrope,system-ui,sans-serif}
.tac-root .tac-top{background:#14161B;border-bottom:1px solid rgba(182,154,98,.25)}
.tac-root .tac-top h2{color:#D9BC7E;font-family:Cinzel,serif}.tac-root .tac-top small{color:#A7A195;font-family:Manrope,sans-serif}
.tac-root .tac-ib{border:1px solid rgba(182,154,98,.35);background:#22252C;border-radius:10px;color:#D8CFBD}
.tac-root .tac-ct{background:#14161B;border-bottom:1px solid rgba(182,154,98,.2)}
.tac-root .tac-ctu{width:42px;height:52px;flex-basis:42px;border:1px solid #96918A;border-radius:8px;background:#22252C}
.tac-root .tac-ctu.e{border-color:#9E4149}
.tac-root .tac-ctu.first{width:42px;height:52px;flex-basis:42px;border:2px solid #D9BC7E;box-shadow:0 0 8px rgba(217,188,126,.35)}
.tac-root .tac-ctu i{background:#C45C54}
.tac-root .tac-info{background:#14161B;border-top:1px solid rgba(182,154,98,.25)}
.tac-root .tac-pt{border:1px solid rgba(182,154,98,.45);border-radius:8px;background:#22252C}
.tac-root .tac-ii .n{color:#D8CFBD}.tac-root .tac-ii .s{color:#A7A195}
.tac-root .tac-bar{height:5px;border:0;border-radius:99px;background:#353943}.tac-root .tac-bar i{background:#C45C54;border-radius:inherit}
.tac-root .tac-cmd{background:#14161B;border-top:1px solid rgba(182,154,98,.2);gap:8px;padding:8px 8px calc(8px + env(safe-area-inset-bottom))}
.tac-root .tac-btn{--c:#D9BC7E;min-height:56px;border:1px solid var(--c);border-radius:10px;background:color-mix(in srgb,var(--c) 13%,#14161B);color:var(--c);font:700 12px Manrope,sans-serif;letter-spacing:.02em;transition:background .18s,transform .18s}
.tac-root .tac-btn span{font:600 9px Manrope,sans-serif;color:#A7A195}
.tac-root .tac-cmd .tac-btn:nth-child(1){--c:#7194B5}.tac-root .tac-cmd .tac-btn:nth-child(2){--c:#C16B37}.tac-root .tac-cmd .tac-btn:nth-child(3){--c:#A78BCB}.tac-root .tac-cmd .tac-btn:nth-child(4){--c:#6D9876}.tac-root .tac-cmd .tac-btn:nth-child(5){--c:#96918A}.tac-root .tac-cmd .tac-btn:nth-child(6){--c:#D9BC7E}.tac-root .tac-cmd{grid-template-columns:repeat(6,minmax(0,1fr));gap:5px}.tac-root .tac-cmd .tac-btn{font-size:11px;padding:2px}.tac-root .tac-cmd .tac-btn span{font-size:8.5px}
.tac-root .tac-btn.ok{--c:#B69A62;background:linear-gradient(#D9BC7E,#B69A62);color:#090A0D}
.tac-root .tac-btn.cx{--c:#96918A}
.tac-root .tac-btn.on{outline:2px solid #D9BC7E;outline-offset:-4px}
`;
function ensureCss(){ if(document.getElementById("mr-tac-css")) return; const s=document.createElement("style"); s.id="mr-tac-css"; s.textContent=CSS; document.head.appendChild(s); }
const $=(tag,cls,html)=>{const e=document.createElement(tag); if(cls) e.className=cls; if(html!=null) e.innerHTML=html; return e;};
const esc=s=>String(s).replace(/[&<>"]/g,c=>({"&":"&amp;","<":"&lt;",">":"&gt;",'"':"&quot;"}[c]));
const clone=o=>JSON.parse(JSON.stringify(o));

/* ---------- impostazioni e integrazione con lo stato esistente ---------- */
function settings(){ const r=STATE.rpg; if(!r.tsettings) r.tsettings={enabled:true,speed:1}; return r.tsettings; }
function enabled(){ const r=STATE&&STATE.rpg; return !r||!r.tsettings||r.tsettings.enabled!==false; }
function setEnabled(v){ settings().enabled=!!v; persist(); }
/* ===================== Tappa 4: Incarichi e Leggi ===================== */
const MAPS_BY_DUNGEON={crypt:["cripta_01","cimitero_06"],grove:["bosco_02","santuario_08"],sewers:["fogne_03"],mines:["miniere_04"],frost:["gelo_05"],fortress:["fortezza_07","ponte_09"],"void":["trono_10"],brokenpact:["ponte_09","fortezza_07"],ashen:["miniere_04"],basilisklair:["santuario_08"],madwizard:["cimitero_06"],godsdungeon:["trono_10"]};
function mapFor(dungeonId,depth,seed){ const l=MAPS_BY_DUNGEON[dungeonId]; if(l) return l[((depth|0)+(seed|0))%l.length]; const ids=Object.keys(C.TAC_MAPS); return ids[((depth|0)+(dungeonId||"x").length)%ids.length]; }
const NAMES_G=["Brenno","Ilda","Osric","Mara","Tobia","Sira"];
function tms(){ const r=STATE.rpg; if(!r.tmissions||typeof r.tmissions!=="object") r.tmissions={v:1,cleared:{},rep:0}; if(!r.tmissions.cleared) r.tmissions.cleared={}; if(typeof r.tmissions.rep!=="number") r.tmissions.rep=0; return r.tmissions; }
function buildAllies(derived,hero,seed,lv,members){
  sweepEq(); const allies=[C.tacHeroOpts(derived,hero.tac,C.tacEquippedItems(hero,rpgInv()))];
  members.forEach(m=>allies.push(C.tacMemberOpts(m,rpgInv())));
  /* 1.148.6: niente compagni automatici, in battaglia vanno solo l'eroe e chi hai assunto tu */
  return allies;
}
function randomLaw(seed){ const ids=C.TAC_LAW_IDS.filter(id=>id!=="passo_misurato"); return ids[(seed>>>3)%ids.length]; }

function startFromDungeon(key, enemy){
  migrate();
  const r=STATE.rpg, hero=rpgHero(), dg=rpgDungeon(hero.dungeonId), derived=rpgDerivedHero(hero,rpgInv()), map=r.dungeonMap;
  const depth=hero.depth||1, seed=(Math.random()*4294967296)>>>0, mapId=mapFor(hero.dungeonId,depth,seed>>>5), slots=C.TAC_MAPS[mapId].e.length;
  const members=deployed(), nAl=Math.max(3,1+members.length);
  const keys=[key], list=[enemy];
  if(map&&map.monsters&&!enemy.boss){
    const [tx,ty]=key.split(",").map(Number);
    Object.keys(map.monsters).forEach(k=>{ if(k===key||list.length>=slots-1||(hero.level<=3&&list.length>=2)) return; const m=map.monsters[k]; if(!m||m.boss||!m.alert) return; const [x,y]=k.split(",").map(Number); if(Math.abs(x-tx)+Math.abs(y-ty)<=3){ keys.push(k); list.push(m); } });
  }
  const early=(hero.level<=3&&!enemy.boss); const want=Math.min(slots,early?Math.max(2,nAl-1):nAl+((depth>=3&&!enemy.boss)?1:0));
  const pool=(dg&&dg.pool&&dg.pool.length)?dg.pool:["Goblin"];
  while(list.length<want){ const nm=pool[Math.floor(Math.random()*pool.length)]; const e=rpgScaleMonster(rpgMonsterData(nm),depth,dg,false); list.push(e); }
  const lv=hero.level, rank=Math.max(1,Math.min(10,Math.ceil(depth/2)));
  const allies=buildAllies(derived,hero,seed,lv,members);
  const enemies=list.map(e=>e.boss?C.tacBossOpts("guardiano",lv,rank,Object.assign({},e,{bossObj:true})):C.tacEnemyOpts(e,rpgMonsterData(e.baseName||e.name),lv,depth));
  enemies.sort((a,b)=>(a.bossObj?-1:b.bossObj?1:0)||((a.kind==="melee"?0:1)-(b.kind==="melee"?0:1)));
  const laws=(depth>=4&&Math.random()<0.25)?[randomLaw(seed)]:[];
  const st=C.tacCreateBattle({seed,mapId,allies,enemies,depth,meta:null,deploy:true,laws,obj:enemy.boss?{k:"boss"}:{k:"annienta"},potions:Math.min(3,hero.potions||0)});
  C.tacDeployAuto(st);
  r.tbattle={v:1,st:clone(st),meta:{id:uid(),keys:keys.slice(0,list.length),killedKeys:keys,dungeonId:hero.dungeonId,depth,startedAt:Date.now(),mission:null,L:lv}};
  M=null;
  rpgLog((enemy.boss?"Il guardiano ":"Un ")+enemy.name+" ti sbarra la strada: la battaglia ha inizio."+(laws.length?" I Custodi impongono una legge: "+C.TAC_LAWS[laws[0]].name+".":""));
  if(enemy.boss) rpgSfxPlay("rpg-boss");
  rpgGo("combat");
}
function startMission(id){
  migrate();
  const r=STATE.rpg, hero=rpgHero(); if(r.tbattle) return false;
  const mi=C.TAC_MISSIONS.findIndex(m=>m.id===id), M0=C.TAC_MAPS[id]; if(mi<0||!M0) return false;
  if(!C.tacMissionUnlocked(tms(),mi)) { gtoast("Incarico ancora bloccato."); return false; }
  const derived=rpgDerivedHero(hero,rpgInv()); if(hero.hp<Math.max(1,derived.maxHp*0.3)){ gtoast("Sei troppo ferito: riposa prima di partire."); return false; }
  const L=hero.level, rank=mi+1, seed=(Math.random()*4294967296)>>>0, members=deployed(), nAl=Math.max(L<=3?2:3,1+members.length);
  const allies=buildAllies(derived,hero,seed,L,members);
  const enemies=C.tacMissionEnemies(id,L,rank,nAl).map(it=>{ let o; if(it.boss) o=C.tacBossOpts(it.boss,L+(it.dl|0),rank,{bossObj:M0.obj&&M0.obj.k==="boss"}); else o=C.tacEnemyOpts(it.enemy,it.mon,L+(it.dl|0),it.depth); o.slot=it.slot; return o; });
  const reinf=[]; if(M0.obj&&M0.obj.k==="sopravvivi"){ const base=enemies.filter(o=>!o.boss), at=M0.e.slice(0,2).map(c=>[c[0],c[1]]); [3,6].forEach(rr=>{ const o=base.slice(0,2).map(x=>{ const c=clone(x); delete c.slot; return c; }); if(o.length) reinf.push({r:rr,o,at}); }); }
  const st=C.tacCreateBattle({seed,mapId:id,allies,enemies,depth:rank,meta:null,deploy:true,reinf,potions:Math.min(3,hero.potions||0),vipName:"Superstite"});
  C.tacDeployAuto(st);
  r.tbattle={v:1,st:clone(st),meta:{id:uid(),keys:[],killedKeys:[],dungeonId:null,depth:rank,startedAt:Date.now(),mission:id,L,rank}};
  try{ C.tacAdvance(C.tacWorldInit(tms()),2); }catch(e){} M=null; rpgLog("Incarico accettato: "+C.TAC_MISSIONS[mi].title+".");
  rpgGo("combat"); return true;
}

/* ---------- 1.5.0: dialoghi di campagna, mappa del mondo, incontri ---------- */
function campSt(){ const tm=tms(); C.tacWorldInit(tm); return tm.camp; }
function castOf(id){ return C.TAC_CAMP.cast.find(x=>x.id===id)||C.TAC_NPCS.find(x=>x.id===id)||null; }
function whoLabel(id){ if(id==="narratore") return ""; if(id==="eroe") return rpgHero().name; const c=castOf(id); return c?c.name:id; }
function dlg(lines,title,done){
  if(!lines||!lines.length){ if(done) done(); return; }
  const card=$("div","tb-brief"); let i=0, ended=false; card.setAttribute("role","dialog"); card.setAttribute("aria-label",title||"Dialogo");
  card.appendChild($("h3",null,esc(title||""))); const who=$("div","tb-cl"), tx=$("p","tb-line"); card.append(who,tx);
  const row=$("div","tb-row"); const nx=btn("Avanti","Avanti",()=>{ if(i>=lines.length-1) fin(); else { i++; show(); } },"tb-btn"), sk=btn("Salta","Salta",()=>fin(),"tb-btn cx"); row.append(sk,nx); card.appendChild(row);
  function show(){ const l=lines[i], c=castOf(l.who); who.textContent=l.who==="narratore"?"":(l.who==="eroe"?whoLabel("eroe"):(c?c.name+" · "+c.role:l.who)); tx.textContent=l.text; tx.style.fontStyle=l.who==="narratore"?"italic":""; nx.textContent=i>=lines.length-1?"Chiudi":"Avanti"; }
  function fin(){ if(ended) return; ended=true; closeBoardModal(); if(done) done(); }
  openBoardModal(card); show();
}
function storyBlock(ch){ const sb=$("div","tb-story"); let h="<b>Capitolo "+ch.chapter+": "+esc(ch.title)+"</b>"; ch.win.forEach(l=>{ const w=whoLabel(l.who); h+="<p>"+(w?"<i>"+esc(w)+":</i> ":"")+esc(l.text)+"</p>"; }); h+="<p class='tb-hook'>"+esc(ch.hook)+"</p>"; sb.innerHTML=h; return sb; }
function startEncounter(enc,reg){
  migrate(); const r=STATE.rpg, hero=rpgHero(); if(r.tbattle) return false;
  const derived=rpgDerivedHero(hero,rpgInv()); if(hero.hp<Math.max(1,derived.maxHp*0.3)){ gtoast("Sei troppo ferito: riposa prima."); return false; }
  const dg=rpgDungeon(hero.dungeonId), depth=Math.max(1,reg.danger*2-1)+((enc.boss&&deployed().length<2)?0:(enc.dep||0)), seed=(Math.random()*4294967296)>>>0, members=deployed(), nAl=Math.max(3,1+members.length);
  const mapId=mapFor(hero.dungeonId,depth,seed>>>5), slots=C.TAC_MAPS[mapId].e.length, lv=hero.level;
  const n=enc.boss?Math.max(1,Math.min(slots,1+Math.max(0,members.length-0),4)):Math.max(2,Math.min(slots,enc.n[0]+Math.floor(Math.random()*(enc.n[1]-enc.n[0]+1)))), list=[];
  for(let i=0;i<n;i++){ const nm=(enc.boss&&i===0)?enc.boss:enc.pool[Math.floor(Math.random()*enc.pool.length)]; list.push(rpgScaleMonster(rpgMonsterData(nm),depth,dg,!!(enc.elite&&i===0))); }
  const allies=buildAllies(derived,hero,seed,lv,members);
  const enemies=list.map(e=>C.tacEnemyOpts(e,rpgMonsterData(e.baseName||e.name),lv,depth)); enemies.sort((a,b)=>((a.kind==="melee"?0:1)-(b.kind==="melee"?0:1)));
  const st=C.tacCreateBattle({seed,mapId,allies,enemies,depth,meta:null,deploy:true,laws:(enc.law?[enc.law]:[]),obj:{k:"annienta"},potions:Math.min(3,hero.potions||0)});
  C.tacDeployAuto(st);
  r.tbattle={v:1,st:clone(st),meta:{id:uid(),keys:[],killedKeys:[],dungeonId:hero.dungeonId,depth,startedAt:Date.now(),mission:null,L:lv,enc:enc.id,comm:enc.comm||null,boss:enc.bossKey||null}};
  try{ C.tacAdvance(C.tacWorldInit(tms()),1); }catch(e){} M=null; rpgLog(enc.title+": "+enc.text+((enc.law&&C.TAC_LAWS[enc.law])?" Legge in vigore: "+C.TAC_LAWS[enc.law].name+".":"")); rpgGo("combat"); return true;
}
function applyEvent(enc){
  const hero=rpgHero(), ef=enc.effect||{}, dm=rpgDerivedHero(hero,rpgInv()), out=[];
  if(ef.gold){ const g=ef.gold>0?ef.gold:-Math.min(hero.gold||0,-ef.gold); hero.gold=(hero.gold||0)+g; out.push((g>=0?"+":"")+g+" oro"); }
  if(ef.hpPct){ hero.hp=Math.max(1,Math.min(dm.maxHp,hero.hp+Math.round(dm.maxHp*ef.hpPct/100))); out.push((ef.hpPct>0?"+":"")+ef.hpPct+"% PF"); }
  if(ef.item==="pozione"){ hero.potions=Math.min(9,(hero.potions||0)+1); out.push("+1 pozione"); }
  else if(ef.item==="erba"){ hero.herbs=(hero.herbs||0)+1; out.push("+1 erba"); }
  try{ persist(); }catch(e){} return out.join(", ");
}
function encounterCard(enc,reg,done){
  const card=$("div","tb-brief"); card.innerHTML="<h3>"+esc(enc.title)+"</h3><p>"+esc(enc.text)+"</p>"; const row=$("div","tb-row");
  if(enc.type==="battaglia"){
    row.appendChild(btn("Fuggi","Fuggi",()=>{ const hero=rpgHero(), lost=Math.floor((hero.gold||0)*0.05); hero.gold-=lost; try{persist();}catch(e){} closeBoardModal(); gtoast(enc.flee+(lost?" (-"+lost+" oro)":"")); done(); },"tb-btn cx"));
    row.appendChild(btn("Combatti","Combatti",()=>{ closeBoardModal(); if(!startEncounter(enc,reg)) done(); },"tb-btn"));
  } else {
    row.appendChild(btn("Prosegui","Prosegui",()=>{ const res=applyEvent(enc); closeBoardModal(); gtoast(enc.title+(res?": "+res:"")); done(); },"tb-btn"));
  }
  card.appendChild(row); openBoardModal(card);
}
function mondoTravel(dest,days){
  const tm=tms(), w=C.tacWorldInit(tm), hero=rpgHero(), dm=rpgDerivedHero(hero,rpgInv());
  if(hero.hp<Math.max(1,dm.maxHp*0.2)){ gtoast("Sei troppo ferito per metterti in viaggio: riposa in una locanda."); return; }
  const cost=C.tacTravelCost(tm,dest,days); w.loc=dest.id; const clk=C.tacAdvance(w,cost.ticks); const tt=C.TAC_WORLD.travelText; if(tt&&tt.length) gtoast((cost.slow?"Il tempo rallenta il cammino. ":"")+tt[(w.day+days)%tt.length]);
  const we=C.tacWeatherAt(clk.day,dest); let enc=C.tacRollEncounter(Math.random,dest,{phase:clk.phase,weather:we,season:clk.season});
  if(!enc){ const se=C.tacSeasonEvent(Math.random,clk,dest); if(se) enc={id:se.id,type:"evento",title:se.title,text:se.text,effect:se.effect}; }
  try{ persist(); }catch(e){}
  if(enc){ w.enc++; encounterCard(enc,dest,()=>coRedraw()); } else coRedraw();
}
function mondoRest(cost,full){
  const hero=rpgHero(), c=comp(), dm=rpgDerivedHero(hero,rpgInv()); if((hero.gold||0)<cost){ gtoast("Servono "+cost+" oro."); return; }
  hero.gold-=cost; hero.hp=dm.maxHp; c.m.forEach(m=>{ m.hp=1; }); gtoast("Riposo completo."+(cost?" -"+cost+" oro.":""));
  const tm=tms(), w=C.tacWorldInit(tm); C.tacAdvance(w,4-(w.tick%4)); const sc=C.tacScenesFor(tm,w.loc); let scene=null; const reg=C.tacRegion(w.loc);
  if(sc.length&&reg&&(reg.services||[]).indexOf("locanda")>=0){ scene=sc[0]; tm.camp.scenesSeen=tm.camp.scenesSeen||{}; tm.camp.scenesSeen[scene.id]=1; const ef=scene.effect||{}; if(ef.gold) hero.gold+=ef.gold; if(ef.hpPct){ hero.hp=Math.min(dm.maxHp,hero.hp+Math.round(dm.maxHp*ef.hpPct/100)); } }
  try{ persist(); }catch(e){} coRedraw(); if(scene) setTimeout(()=>dlg(scene.lines,scene.title),120);
}
const WEA_IT={sereno:"sereno",nuvoloso:"nuvoloso",pioggia:"pioggia",nebbia:"nebbia",neve:"neve",tempesta:"tempesta"};
function tcost(tm,o){ const c=C.tacTravelCost(tm,o.region,o.days); return c.days+" giorn"+(c.days>1?"i":"o")+(c.slow?", rallentato da "+WEA_IT[c.weather]:""); }

function npcTalk(npc,beat){
  const tm=tms(); const run=()=>{
    const card=$("div","tb-brief"); card.innerHTML="<h3>"+esc(beat.title)+"</h3><p>Che cosa fai?</p>"; const col=$("div","tb-col");
    beat.choices.forEach(ch=>{ const b=btn(esc(ch.label),ch.label,()=>{
      const fx=C.tacSocApply(tm,npc,beat,ch); closeBoardModal(); if(!fx){ coRedraw(); return; }
      const hero=rpgHero(), dm=rpgDerivedHero(hero,rpgInv()), out=[];
      if(fx.gold){ const g=fx.gold>0?fx.gold:-Math.min(hero.gold||0,-fx.gold); hero.gold=(hero.gold||0)+g; out.push((g>=0?"+":"")+g+" oro"); }
      if(fx.hpPct){ hero.hp=Math.max(1,Math.min(dm.maxHp,hero.hp+Math.round(dm.maxHp*fx.hpPct/100))); out.push((fx.hpPct>0?"+":"")+fx.hpPct+"% PF"); }
      if(fx.item==="pozione"){ hero.potions=Math.min(9,(hero.potions||0)+1); out.push("+1 pozione"); } else if(fx.item==="erba"){ hero.herbs=(hero.herbs||0)+1; out.push("+1 erba"); }
      Object.keys(fx.rep||{}).forEach(k=>{ const f=C.tacFaction(k); if(f) out.push(f.name+" "+(fx.rep[k]>0?"+":"")+fx.rep[k]); });
      try{ persist(); }catch(e){}
      dlg([{who:npc.id,text:ch.reply}],npc.name,()=>{ if(out.length) gtoast(out.join(", ")); coRedraw(); });
    },"tb-btn"); col.appendChild(b); });
    card.appendChild(col); openBoardModal(card); };
  dlg(beat.lines,npc.name+": "+beat.title,run);
}
function socSection(root,tm,clk,cur){
  const npcs=C.tacNpcsAt(clk,cur.id);
  if(npcs.length){ root.appendChild($("h3",null,"Persone")); npcs.forEach(n=>{ const q=C.tacNpcBeat(tm,n), f=n.faction?C.tacFaction(n.faction):null, card=$("div","card");
    card.innerHTML="<b>"+esc(n.name)+"</b> <small>("+esc(n.role)+(f?" · "+esc(f.name):"")+")</small><div class='muted'>"+esc(n.look)+"</div><div><i>«"+esc(C.tacNpcGreet(tm,n))+"»</i></div>"+(q.done?"<div class='muted'>Non ha altro da raccontarti, per ora.</div>":q.beat?"":"<div class='muted'>Ha altro da dire quando avrai compiuto più imprese ("+q.wait+").</div>");
    if(q.beat){ const ac=$("div","acts"); ac.appendChild(coBtn("Parla: "+q.beat.title,()=>npcTalk(n,q.beat),"")); card.appendChild(ac); } root.appendChild(card); }); }
  if((cur.services||[]).indexOf("locanda")>=0||cur.kind==="citta"){ const rm=C.tacRumorsFor(tm,clk,cur.id,2); if(rm.length){ root.appendChild($("h3",null,"Voci di taverna")); rm.forEach(r=>root.appendChild($("div","card muted","«"+esc(r.text)+"»"))); } }
}
function repSection(root,tm){
  const s=C.tacSoc(tm); root.appendChild($("h3",null,"Fazioni")); C.TAC_FAC.factions.forEach(f=>{ const v=s.rep[f.id], t=C.tacFacTier(v), card=$("div","card"); card.innerHTML="<b>"+esc(f.name)+"</b> <small>("+esc(C.tacFacTierName(f,t))+", "+(v>0?"+":"")+v+")</small><div class='muted'>"+esc(f.motto)+"<br>Sede: "+esc((C.tacRegion(f.seat)||{}).name||f.seat)+". "+esc(C.tacPerkText(t))+"</div>"; root.appendChild(card); });
}

function ecoSection(root,tm,clk,cur,sv2,night){
  const here=C.tacBossHere(tm,clk,cur.id), tro=C.tacEco(tm).trophy, nt=Object.keys(tro).reduce((a,k)=>a+(tro[k]|0),0);
  root.appendChild($("h3",null,"Caccia e mercato"));
  const info=$("div","card"); let h="<div class='muted'>"+esc(C.TAC_ECO.notes[clk.season]||"")+"</div>";
  if(sv2.indexOf("emporio")>=0){ const m=C.tacEcoMul(tm,cur,clk); h+="<div>Prezzi a "+esc(cur.name)+": "+esc(C.tacEcoLabel(m))+".</div>"; }
  if(nt) h+="<div class='muted'>Trofei di caccia: "+nt+".</div>";
  info.innerHTML=h; root.appendChild(info);
  here.forEach(x=>{ const card=$("div","card"); card.innerHTML="<b>"+esc(x.b.name)+"</b><div class='muted'>"+esc(x.b.text)+"<br>Taglia: circa "+C.tacBossReward(x.b,rpgHero().level).gold+" oro e "+x.b.rep+" reputazione.<br>Consigliato: almeno due compagni schierati. Da soli, il capo arriva senza scorta.</div>"; const ac=$("div","acts"); ac.appendChild(coBtn("Dai la caccia",()=>{ const reg=cur; if(startEncounter(C.tacBossEnc(x),reg)){} },"")); card.appendChild(ac); root.appendChild(card); });
  if((cur.services||[]).indexOf("locanda")>=0||cur.kind==="citta"){ C.tacBossRumors(tm,clk,cur.id).slice(0,2).forEach(t=>root.appendChild($("div","card muted","«"+esc(t)+"»"))); }
}
/* ---------- 1.10.0: mondo vivente (botteghe del server, cronaca, «Mentre eri via») ---------- */
const MW=MRTAC_WORLD; const PRE_DAYS=8, dayN=d=>(d|0)+1;
const mb=(t,fn,dis,cx)=>coBtn(t,fn,"tb-btn sm"+(cx?" cx":""),dis), mrow=()=>$("div","tb-row wrap");
const tx=(tag,cls,text)=>{ const e=document.createElement(tag); if(cls) e.className=cls; if(text!=null) e.textContent=text; return e; };
MW.bind({
  tm:()=>{ try{ return (STATE&&STATE.rpg&&STATE.rpg.tmissions&&typeof STATE.rpg.tmissions==="object")?STATE.rpg.tmissions:null; }catch(e){ return null; } },
  hero:()=>{ try{ return STATE&&STATE.rpg&&STATE.rpg.hero?rpgHero():null; }catch(e){ return null; } },
  persist:()=>{ try{ persist(); }catch(e){} },
  regionOpen:id=>{ try{ const r=C.tacRegion(id); return r?C.tacRegionOpen(tms(),r):true; }catch(e){ return true; } },
  grant:info=>grantGoods(info)
});
function grantGoods(info){
  const it=info&&info.item; if(!it||it.cat==="servizio") return; const h=rpgHero();
  if(it.cat==="pozione"&&(h.potions||0)<9){ h.potions=(h.potions||0)+1; return; }
  if(it.cat==="erba"){ h.herbs=(h.herbs||0)+1; return; }
  const iv=STATE.rpg.inventory||(STATE.rpg.inventory=[]); let s=iv.find(i=>i.wid===it.id);
  if(!s){ s={id:"w"+(++RPG_LOOT_SEQ)+uid(),kind:"relic",slot:"relic",name:it.nome,wid:it.id,rarity:it.rar==="raro"?"rare":it.rar==="non_comune"?"uncommon":"common",value:Math.max(1,Math.round(it.prezzo/2)),qty:0,plus:0,tier:0,ac:0,atk:0,icon:"relic",stackable:true,lore:"Merce comprata"+(info.shopName?" da "+info.shopName:"")+". Il mercante di Hollowmark la ritira."}; iv.push(s); }
  s.qty=(s.qty||0)+1;
}
function worldAgo(st){ const m=st.ageMin; return m<1?"adesso":m<60?m+" min fa":Math.round(m/60)+" h fa"; }
function worldHeader(root){
  const st=MW.status(), card=$("div","card"); let t, d="";
  if(st.mode==="live"){ t="Mondo vivente: collegato"; d="Mondo: giorno "+dayN(st.day)+", stagione "+st.season+". Dati aggiornati "+worldAgo(st)+"."; }
  else if(st.mode==="cache"){ t="Mondo vivente: non raggiungibile"; d="Il mondo non risponde, riprova più tardi. Uso i dati salvati "+worldAgo(st)+": le botteghe restano consultabili."; }
  else if(st.mode==="off"){ t="Mondo vivente: spento"; d="Gioco con il mondo locale. Puoi riaccenderlo quando vuoi."; }
  else if(/regole/.test(st.why||"")){ t="Mondo vivente: da aggiornare"; d="Il mondo è stato aggiornato: serve una versione nuova di Mythrender. Intanto gioco con il mondo locale."; }
  else { t="Mondo vivente: non raggiungibile"; d=(st.why==="offline"?"Sei senza rete. Gioco con il mondo locale e riprovo da solo.":"Il mondo non risponde, riprova più tardi. Intanto gioco con il mondo locale."); }
  card.appendChild(tx("b",null,t)); card.appendChild(tx("div","muted",d));
  if(st.pending) card.appendChild(tx("div","muted","Richieste alle botteghe in attesa: "+st.pending+"."));
  const ac=$("div","acts"); ac.appendChild(coBtn(st.enabled?"Spegni":"Accendi",()=>{ MW.setEnabled(!st.enabled); coRedraw(); },"")); if(st.enabled) ac.appendChild(coBtn("Aggiorna",()=>{ MW.refresh({force:true}).then(()=>coRedraw()); gtoast("Controllo il mondo..."); },"")); card.appendChild(ac); root.appendChild(card);
  const bk=MW.debt(); if(bk>0){ const dc=$("div","card"); dc.appendChild(tx("b",null,"Debito con i negozianti: "+bk+" monete")); dc.appendChild(tx("div","muted","«"+MW.MSG_PENALE+"»")); dc.appendChild(tx("div","muted",MW.MSG_DEBITO)); const a2=$("div","acts"); const g=rpgHero().gold|0; a2.appendChild(coBtn("Salda "+Math.min(g,bk)+" monete",()=>{ const r=MW.act("salda","",""); gtoast(r.msg); coRedraw(); },"",g<=0)); dc.appendChild(a2); root.appendChild(dc); }
}
function worldChron(root,cur){
  const L0=MW.events({regionId:cur.id,limit:30}), L=MW.groupEvents(L0).slice(0,4), G2=MW.groupEvents(MW.events({limit:30}).filter(e=>!L0.some(x=>x.id===e.id))).slice(0,3); const all=L.concat(G2).slice(0,6); if(!all.length) return;
  root.appendChild($("h3",null,"Cronaca del mondo")); all.forEach(e=>{ const c=$("div","card muted"); c.appendChild(tx("small",null,"Mondo: giorno "+dayN(e.day))); c.appendChild(tx("div",null,e.text+(e.count>1?" (x"+e.count+")":""))); root.appendChild(c); });
}
function worldShopsSection(root,cur){
  if(!MW.usable()) return; const L=MW.shops(cur.id); if(!L.length) return;
  root.appendChild($("h3",null,"Botteghe di "+cur.name));
  L.forEach(s=>{ const card=$("div","card"); card.appendChild(tx("b",null,s.name)); card.appendChild(tx("small",null," ("+s.kindName.toLowerCase()+")"));
    if(s.open) card.appendChild(tx("div","muted","Gestita da "+s.owner.name+", "+s.owner.age+" anni."));
    else { const cd=tx("div","muted",""); const upd=()=>{ const left=MW.closedLeft(shopNow(s.id)); cd.textContent=(s.dead?"Il proprietario, "+s.owner.name+" ("+s.owner.age+" anni), è morto. ":"")+"Chiusa"+(left===null?".":left>0?": riapre fra "+MW.fmtLeft(left)+".":": attendo il prossimo giro del mondo per la riapertura."); }; upd(); card.appendChild(cd); tick(cd,upd); }
    const ac=$("div","acts"); ac.appendChild(coBtn("Entra",()=>openShop(s.id),"")); card.appendChild(ac); root.appendChild(card); });
}
function shopNow(id){ const c=MW._cache().shops[id]; return c||null; }
function tick(node,fn){ const iv=setInterval(()=>{ if(!node.isConnected){ clearInterval(iv); return; } fn(); },1000); }
let shopOpen=null, shopUnsub=null;
function closeShop(){ if(shopUnsub){ shopUnsub(); shopUnsub=null; } shopOpen=null; closeBoardModal(); }
function openShop(id){
  closeBoardModal(); const card=$("div","tb-brief"); card.setAttribute("role","dialog"); shopOpen={id,card,armed:null};
  const draw=()=>drawShop(card); draw(); openBoardModal(card);
  const m=boardModal; if(m) m.addEventListener("pointerdown",e=>{ if(e.target===m&&shopUnsub){ shopUnsub(); shopUnsub=null; shopOpen=null; } });
  if(shopUnsub) shopUnsub(); shopUnsub=MW.subscribe(()=>{ if(!card.isConnected){ if(shopUnsub){ shopUnsub(); shopUnsub=null; } return; } draw(); });
}
function drawShop(card){
  const id=shopOpen.id, s=MW.shop(id); card.innerHTML=""; const h=rpgHero(), gold=h.gold|0;
  const closeRow=()=>{ const r=mrow(); r.appendChild(mb("Chiudi",closeShop,false,true)); card.appendChild(r); };
  if(!s){ card.appendChild(tx("h3",null,"Bottega non raggiungibile")); card.appendChild(tx("p","muted","Il mondo non risponde, riprova più tardi. Puoi sempre usare l'Emporio del Sapere.")); closeRow(); return; }
  card.appendChild(tx("h3",null,s.name)); card.appendChild(tx("p",null,s.kindName+" · "+(s.open?"gestita da "+s.owner.name+", "+s.owner.age+" anni":"chiusa")));
  card.appendChild(tx("p","muted","Oro: "+gold));
  if(!s.open){ const cd=tx("p",null,""); const upd=()=>{ const sc=shopNow(id), left=MW.closedLeft(sc); cd.textContent=(s.dead?s.owner.name+" è morto a "+s.owner.age+" anni. ":"")+(left===null?"La bottega è chiusa.":left>0?"Riapre fra "+MW.fmtLeft(left)+", con un nuovo gestore.":"Attendo il prossimo giro del mondo per la riapertura."); }; upd(); card.appendChild(cd); tick(cd,upd); }
  const d=MW.debt(); if(d>0){ const b=$("div","tb-story"); b.appendChild(tx("p",null,"Debito: "+d+" monete.")); b.appendChild(tx("p","tb-hook","«"+MW.MSG_PENALE+"»")); card.appendChild(b); const dr=mrow(); dr.appendChild(mb("Salda "+Math.min(gold,d)+" monete",()=>send("salda","",""),gold<=0)); card.appendChild(dr); }
  const od=MW.orders(id); if(od.length){ card.appendChild(tx("h3",null,"Prenotazioni")); od.forEach(o=>{ const r=$("div","card"); r.appendChild(tx("b",null,o.nome)); r.appendChild(tx("div","muted","Anticipo versato "+o.deposit+", restano "+o.rest+" monete."+(o.daysLeft!=null?" Scade fra "+MW.spanDays(o.daysLeft)+".":""))); const a=mrow(); const key="rinuncia|"+o.item;
      a.appendChild(mb("Ritira",()=>send("ritira",id,o.item),!s.open||gold<o.rest||d>0));
      a.appendChild(mb(shopOpen.armed===key?"Conferma la rinuncia":"Rinuncia",()=>{ if(shopOpen.armed===key){ shopOpen.armed=null; send("rinuncia",id,o.item); } else { shopOpen.armed=key; drawShop(card); } },false,shopOpen.armed!==key));
      r.appendChild(a); card.appendChild(r); }); }
  if(s.open){ card.appendChild(tx("h3",null,"Merce")); card.appendChild(tx("p","muted","Prenotare riserva la merce per "+MW.spanDays(PRE_DAYS)+": paghi subito un anticipo del 5%, il resto al ritiro.")); if(!s.stock.length) card.appendChild(tx("p","muted","Gli scaffali sono vuoti fino al prossimo rifornimento."));
    s.stock.forEach(x=>{ const r=$("div","card"); r.appendChild(tx("b",null,x.nome)); r.appendChild(tx("small",null," ("+x.rarName+", "+x.qty+" in bottega)")); r.appendChild(tx("div","muted","Prezzo: "+x.price+" monete."));
      const a=mrow(); const booked=od.some(o=>o.item===x.id), dep=Math.max(1,Math.round(x.price*0.05));
      a.appendChild(mb("Prenota, anticipo "+dep,()=>send("preordina",id,x.id),booked||gold<dep||d>0)); a.appendChild(mb("Compra, "+x.price+" monete",()=>send("acquista",id,x.id),gold<x.price||d>0)); r.appendChild(a); card.appendChild(r); }); }
  const nt=MW.lastNote(); if(nt) card.appendChild(tx("p","tb-tip",nt.text));
  closeRow();
}
function send(kind,shop,item){ const r=MW.act(kind,shop,item); if(!r.ok||r.dup){ gtoast(r.msg); } else MW.clearNote(); if(shopOpen) drawShop(shopOpen.card); if(!r.ok||r.dup) return; MW.flush().then(()=>{ if(shopOpen) drawShop(shopOpen.card); try{ if(coRoot&&coTab==="mondo") coRedraw(); }catch(e){} }); }
let awayShown=false;
function worldAway(){
  if(awayShown||!MW.usable()) return; const a=MW.whileAway(); if(!a) return; awayShown=true;
  const card=$("div","tb-brief"); card.setAttribute("role","dialog"); card.setAttribute("aria-label","Mentre eri via");
  card.appendChild(tx("h3",null,"Mentre eri via")); card.appendChild(tx("p","muted",a.fromDay===a.toDay?"Mondo: giorno "+dayN(a.toDay):"Mondo: dal giorno "+dayN(a.fromDay)+" al giorno "+dayN(a.toDay)));
  MW.groupEvents(a.items).forEach(e=>{ const b=$("div","tb-story"); b.appendChild(tx("p",null,e.text+(e.count>1?" (x"+e.count+")":""))); card.appendChild(b); });
  if(a.more) card.appendChild(tx("p","muted","E altre "+a.more+" notizie nella cronaca del mondo."));
  const row=$("div","tb-row"); row.appendChild(mb("Ho capito",()=>{ MW.ackAway(); closeBoardModal(); awayShown=false; })); card.appendChild(row); openBoardModal(card);
}
let touchAt=0;
function worldTouch(){ try{ const t=Date.now(); if(t-touchAt>=20000){ touchAt=t; const st=MW.status(); if(st.enabled&&(st.mode!=="live"||st.ageMin>=10)) MW.refresh().then(()=>{ if(coRoot&&coTab==="mondo") coRedraw(); }); } setTimeout(worldAway,1500); }catch(e){} }
setTimeout(()=>{ try{ MW.boot(); }catch(e){} },4000);
const TAC_KIND_IT={citta:"città",bosco:"bosco",rovina:"rovina",villaggio:"villaggio",palude:"palude",fortezza:"fortezza",miniera:"miniera",passo:"passo di montagna"};
const kindIt=k=>TAC_KIND_IT[k]||String(k||"");
const PHASE_IT={alba:"all'alba",giorno:"di giorno",tramonto:"al tramonto",notte:"di notte"};
function coMondo(root){
  const tm=tms(), w=C.tacWorldInit(tm), cs=tm.camp, cur=C.tacRegion(w.loc), hero=rpgHero(), L=hero.level;
  if(!cs.pro){ cs.pro=true; try{persist();}catch(e){} setTimeout(()=>dlg(C.TAC_CAMP.prologue,"Prologo"),50); }
  root.appendChild($("h3",null,"Mondo di Hollowmark"));
  try{ worldTouch(); worldHeader(root); }catch(e){}
  const clk=C.tacClock(w), we=C.tacWeatherAt(clk.day,cur), atm=C.tacAtmos(clk,cur,we), mkt=C.tacMarketDay(clk), fe=C.tacFestivalToday(clk,cur.id), hr=C.tacHerald(clk), night=clk.phase===3;
  const hd=$("div","card"); hd.innerHTML="<b>Campagna: giorno "+clk.dom+" · "+esc(clk.monthName)+", anno "+clk.year+"</b> · "+esc(clk.season)+" · "+esc(PHASE_IT[clk.phaseName]||clk.phaseName)+" · "+esc((C.TAC_TIME.weather[we]||we).split(/[.:]/)[0].toLowerCase())+"<div class='muted'>"+esc(C.TAC_TIME.phases[clk.phaseName]||"")+"</div>"+(mkt&&(cur.services||[]).indexOf("emporio")>=0?"<div><b>"+esc(C.TAC_FEST.market.name)+".</b> "+esc(C.TAC_FEST.market.text)+"</div>":"")+(hr?"<div class='muted'><i>Il banditore: «"+esc(hr.text)+"»</i></div>":""); root.appendChild(hd);
  root.appendChild($("p","muted","Sei a <b>"+esc(cur.name)+"</b> ("+esc(kindIt(cur.kind))+"). "+esc(cur.desc)+"<br><i>"+atm.map(esc).join(" ")+"</i>"));
  const fkey=fe?fe.id+":"+clk.year:null; tm.camp.fest=tm.camp.fest||{};
  if(fe){ const fc=$("div","card"); fc.innerHTML="<b>"+esc(fe.name)+"</b><div class='muted'>"+esc(fe.text)+"</div>"; const fa=$("div","acts"); fa.appendChild(coBtn(tm.camp.fest[fkey]?"Già vissuta":fe.cta,()=>{ const ef=fe.effect||{}, dm=rpgDerivedHero(hero,rpgInv()); tm.camp.fest[fkey]=1; if(ef.gold) hero.gold=(hero.gold||0)+ef.gold; if(ef.hpPct) hero.hp=Math.min(dm.maxHp,hero.hp+Math.round(dm.maxHp*ef.hpPct/100)); if(ef.rep) tm.rep+=ef.rep; if(ef.item==="pozione") hero.potions=Math.min(9,(hero.potions||0)+1); if(ef.item==="erba") hero.herbs=(hero.herbs||0)+1; try{persist();}catch(e){} gtoast(fe.name+": vissuta."); coRedraw(); },"",!!tm.camp.fest[fkey])); fc.appendChild(fa); root.appendChild(fc); }
  const NS="http://www.w3.org/2000/svg", sv=document.createElementNS(NS,"svg"); sv.setAttribute("viewBox","0 -2 100 110"); sv.setAttribute("class","tw-map"); sv.setAttribute("role","img"); sv.setAttribute("aria-label","Mappa del mondo");
  const mk=(t,a)=>{ const e=document.createElementNS(NS,t); Object.keys(a).forEach(k=>e.setAttribute(k,a[k])); return e; };
  const opts=C.tacTravelOptions(tm), optId={}; opts.forEach(o=>{ optId[o.id]=o; });
  C.TAC_WORLD.regions.forEach(r=>{ r.links.forEach(id=>{ if(id<r.id) return; const q=C.tacRegion(id); if(q) sv.appendChild(mk("line",{x1:r.x,y1:r.y,x2:q.x,y2:q.y,stroke:(r.id===w.loc||id===w.loc)?"#e8b84a":"#5a4a30","stroke-width":(r.id===w.loc||id===w.loc)?1.2:0.6})); }); });
  C.TAC_WORLD.regions.forEach(r=>{ const open=C.tacRegionOpen(tm,r), here=r.id===w.loc, go=optId[r.id]; const g=mk("g",{style:go&&go.open?"cursor:pointer":""});
    g.appendChild(mk("circle",{cx:r.x,cy:r.y,r:here?4:3,fill:here?"#e8b84a":open?(r.mission&&!(tm.cleared&&tm.cleared[r.mission])?"#d4501a":"#6aa0ff"):"#444","stroke":"#14100b","stroke-width":0.6}));
    const t=mk("text",{x:r.x,y:r.y+7,"text-anchor":"middle","font-size":3.4,fill:"#f1e7d4"}); t.textContent=r.name; g.appendChild(t);
    if(go&&go.open) g.addEventListener("click",()=>mondoTravel(go.region,go.days)); sv.appendChild(g); });
  root.appendChild(sv);
  root.appendChild($("h3",null,"Dove andare"));
  opts.forEach(o=>{ const row=$("div","card"); row.innerHTML="<b>"+esc(o.region.name)+"</b> <small>("+esc(kindIt(o.region.kind))+" · pericolo "+o.region.danger+" · "+tcost(tm,o)+")</small>"+(o.open?"":"<div class='muted'>Chiuso: prima compi «"+esc((C.TAC_MISSIONS.find(m=>m.id===o.region.unlockMission)||{}).title||"")+"»</div>"); const ac=$("div","acts"); ac.appendChild(coBtn("Viaggia",()=>mondoTravel(o.region,o.days),"",!o.open)); row.appendChild(ac); root.appendChild(row); });
  root.appendChild($("h3",null,"Qui"));
  const sv2=cur.services||[], acs=$("div","acts"); 
  if(sv2.indexOf("locanda")>=0||sv2.indexOf("tempio")>=0){ const pm=C.tacPriceMul(tm,cur.id), free=C.tacRestFree(tm,cur.id), barred=C.tacRestBarred(tm,cur.id), cost=free?0:Math.round((8+L*3)*pm); acs.appendChild(coBtn(barred?"Alloggio rifiutato":"Riposa ("+(free?"gratis":cost+" oro")+")",()=>mondoRest(cost),"",barred)); }
  if(sv2.indexOf("emporio")>=0&&night) acs.appendChild($("div","muted",esc(C.TAC_TIME.closed.emporio)));
  if(sv2.indexOf("emporio")>=0&&!night){ const pc=Math.round((20+L*4)*(mkt?(1-C.TAC_FEST.market.discount):1)*C.tacPriceMul(tm,cur.id)*C.tacEcoMul(tm,cur,clk)); acs.appendChild(coBtn("Pozione ("+pc+" oro)",()=>{ if((hero.gold||0)<pc){ gtoast("Servono "+pc+" oro."); return; } if((hero.potions||0)>=9){ gtoast("Hai già 9 pozioni."); return; } hero.gold-=pc; hero.potions=(hero.potions||0)+1; try{ C.tacBuy(tm,cur.id,clk.day); }catch(e){} try{persist();}catch(e){} coRedraw(); },"")); acs.appendChild(coBtn("Emporio",()=>{ coTab="emporio"; coRedraw(); },"")); }
  if(sv2.indexOf("addestratore")>=0&&night) acs.appendChild($("div","muted",esc(C.TAC_TIME.closed.addestratore)));
  if(sv2.indexOf("addestratore")>=0&&!night) acs.appendChild(coBtn("Mestieri",()=>{ coTab="mestieri"; coRedraw(); },""));
  if(sv2.indexOf("fabbro")>=0&&night) acs.appendChild($("div","muted",esc(C.TAC_TIME.closed.fabbro)));
  if(sv2.indexOf("fabbro")>=0&&!night) acs.appendChild(coBtn("Equipaggio",()=>{ coTab="equip"; coRedraw(); },""));
  if(sv2.indexOf("gilda")>=0) acs.appendChild(coBtn("Bacheca della Gilda",()=>{ try{ rpgGo("guild"); }catch(e){} },""));
  if(acs.children.length){ const c=$("div","card"); c.innerHTML="<div class='muted'>Servizi: "+esc(sv2.join(", "))+"</div>"; c.appendChild(acs); root.appendChild(c); }
  if(cur.mission){ const mi=C.TAC_MISSIONS.findIndex(m=>m.id===cur.mission), T=C.TAC_MISSIONS[mi], ok=C.tacMissionUnlocked(tm,mi), done=tm.cleared&&tm.cleared[T.id]; const c=$("div","card");
    c.innerHTML="<b>Incarico: "+esc(T.title)+"</b>"+(done?" <small>(compiuto)</small>":"")+"<div class='muted'>"+esc(T.client)+(ok?"":" · bloccato: compi l'incarico precedente")+"</div>"; const ac=$("div","acts"); ac.appendChild(coBtn("Apri l'incarico",()=>openBoardModal(briefing(mi)),"",!ok)); c.appendChild(ac); root.appendChild(c); }
  socSection(root,tm,clk,cur);
  try{ worldShopsSection(root,cur); }catch(e){}
  ecoSection(root,tm,clk,cur,sv2,night);
  const cq=C.tacCommissionsAt(tm,w.loc);
  if(cq.length){ root.appendChild($("h3",null,"Commissioni")); root.appendChild($("p","muted",esc(C.TAC_COMM.intro)));
    cq.forEach(o=>{ const q=o.c, card=$("div","card"); card.innerHTML="<b>"+esc(q.title)+"</b>"+(o.done?" <small>(compiuta)</small>":"")+"<div class='muted'>"+esc(q.client)+"<br>"+esc(q.brief)+"<br>Premio: "+q.rewardGold+" oro, "+q.rewardRep+" reputazione"+(q.law&&C.TAC_LAWS[q.law]?" · Legge: "+esc(C.TAC_LAWS[q.law].name):"")+(o.open?"":"<br><i>Disponibile dopo "+q.minChapter+" incarichi principali.</i>")+"</div>";
      const ac=$("div","acts"); ac.appendChild(coBtn(o.done?"Compiuta":"Accetta",()=>{ if(!startEncounter({id:q.id,comm:q.id,title:q.title,text:q.brief,pool:q.pool,n:q.n,elite:q.elite,law:q.law,dep:Math.floor(q.minChapter/2)},C.tacRegion(w.loc))) coRedraw(); },"",!o.open||o.done)); card.appendChild(ac); root.appendChild(card); }); }
  const dn=(C.TAC_SCENES.diary||[]).filter(d=>tm.cleared&&tm.cleared[d.mission]);
  if(dn.length){ root.appendChild($("h3",null,"Diario")); dn.forEach(d=>{ const ch=C.tacChapterOf(d.mission), c=$("div","card"); c.innerHTML="<small>Capitolo "+(ch?ch.chapter+": "+esc(ch.title):"")+"</small><div>"+esc(d.text)+"</div>"; root.appendChild(c); }); }
  try{ worldChron(root,cur); }catch(e){}
  repSection(root,tm);
  const ap=$("div","acts"); ap.appendChild(coBtn("Rileggi il prologo",()=>dlg(C.TAC_CAMP.prologue,"Prologo"),"")); if(tm.cleared&&tm.cleared.trono_10) ap.appendChild(coBtn("Epilogo",()=>dlg(C.TAC_CAMP.epilogue,"Epilogo"),"")); root.appendChild(ap);
}
/* ---------- migrazione 1.145.0 -> 1.148.0 (idempotente, con copia di sicurezza) ---------- */
function charNeeds(h){ return !!(h&&!(h.tac&&h.tac.v===C.TAC_VERSION&&h.tac.pv===C.TAC_PV)); }
function coNeeds(h){ return !!(h&&h.company&&(h.company.m||[]).some(m=>charNeeds(m))); }
function needsMigration(r){ return !!(r&&(charNeeds(r.hero)||coNeeds(r.hero)||(r.roster||[]).some(s=>s&&(charNeeds(s.hero)||coNeeds(s.hero)))||(r.hero&&!r.hero.company)||!r.tmissions||(r.tbattle&&r.tbattle.st&&r.tbattle.st.v<3))); }
function migrate(){
  const r=(typeof STATE!=="undefined")&&STATE&&STATE.rpg; if(!r||!needsMigration(r)) return false;
  try{ const sk=(typeof SAVEKEY!=="undefined"?SAVEKEY:"grimorio_dnd_v1"); const k=sk+((r.hero&&r.hero.tac)?"_pretac147":"_pretac"); if(!localStorage.getItem(k)) localStorage.setItem(k,JSON.stringify(r)); if(!r.tmissions&&!localStorage.getItem(sk+"_pre148")) localStorage.setItem(sk+"_pre148",JSON.stringify(r)); }catch(e){}
  const heroes=[r.hero].concat((r.roster||[]).map(s=>s&&s.hero)).filter(Boolean), snap=heroes.map(h=>JSON.stringify({tac:h.tac,company:h.company,eq:h.eq}));
  const mig=h=>{ C.tacMigrateChar(h); if(!h.company) h.company={m:[],dep:[]}; (h.company.m||[]).forEach(m=>C.tacMigrateChar(m)); };
  try{ heroes.forEach(mig); }catch(e){ console.error("[Mythrender] migrazione padronanza annullata",e); heroes.forEach((h,i)=>{ const o=JSON.parse(snap[i]); if(o.tac===undefined) delete h.tac; else h.tac=o.tac; if(o.company===undefined) delete h.company; else h.company=o.company; if(o.eq===undefined) delete h.eq; else h.eq=o.eq; }); return false; }
  if(r.tbattle&&r.tbattle.st&&r.tbattle.st.v<3){ try{ C.tacPatchBattle(r.tbattle.st); if(r.tbattle.meta&&!r.tbattle.meta.id) r.tbattle.meta.id=uid(); }catch(e){ r.tbattle=null; } }
  tms();
  try{ persist(); }catch(e){}
  return true;
}

/* ---------- vista ---------- */
function view(){
  ensureCss(); migrate();
  const tb=STATE.rpg.tbattle; if(!tb) return $("div");
  if(!M || M.tb!==tb) build(tb);
  return M.root;
}
const MON_IT={"Skeleton":"Scheletro","Giant Spider":"Ragno gigante","Dire Wolf":"Lupo feroce","Hellhound":"Segugio infernale","Wraith":"Spettro","Stone Golem":"Golem di pietra","Orc":"Orco","Basilisk":"Basilisco","Zombie":"Zombi","Bandit":"Bandito","Cultist":"Cultista","Wyvern":"Viverna","Vampire":"Vampiro","Hydra":"Idra"};
function monLabel(n){ n=String(n==null?"":n); const m=/^Elite\s+(.+)$/.exec(n); if(m) return (MON_IT[m[1]]||m[1])+" d'élite"; return MON_IT[n]||n; }
function build(tb){
  if(M) teardown();
  const st=clone(tb.st); try{ st.units.forEach(u=>{ if(!u.ally&&u.team!=="a"&&u.baseName) u.name=monLabel(u.name); }); }catch(e){} M={tb,st,meta:tb.meta,mode:"idle",sel:null,pend:null,toastT:0,speed:settings().speed||1,savedTurn:-1,aiBusy:false,portraits:{},ended:false};
  const root=$("div","tac-root"); M.root=root;
  root.setAttribute("role","application"); root.setAttribute("aria-label","Battaglia Tattica");
  const top=$("div","tac-top"); M.title=$("h2"); top.append(btn("☰","Menu",openMenu,"tac-ib"),M.title);
  M.bSpeed=btn("1×","Velocità",cycleSpeed,"tac-ib"); M.bZoom=btn("🔍","Zoom",()=>{M.R.cycleZoom();M.R.centerOn(...actorXY());},"tac-ib"); M.bSkip=btn("⏩","Salta animazioni",()=>M.R.skip(),"tac-ib");
  M.ct=$("div","tac-ct"); M.ct.setAttribute("aria-label","Ordine dei turni");
  M.stage=$("div","tac-stage"); M.stage.tabIndex=0;
  M.info=$("div","tac-info"); M.cmd=$("div","tac-cmd");
  M.left=$("div","tac-left"); M.right=$("div","tac-right"); M.info2=$("div","tac-info"); M.log=$("div","tac-log"); M.right.append(M.info2,M.log);
  root.append(top,M.ct,M.stage,M.info,M.cmd,M.left,M.right);
  const R=R0.create(M.stage,{padRight:56,onArt:()=>{ try{ M.portraits={}; refresh(); }catch(e){} },sfx:n=>MRTAC_SFX.play(n),haptic:ms=>{ try{ if(STATE.settings&&STATE.settings.haptics===false) return; if(typeof mrHaptic==="function") mrHaptic(ms); else if(navigator.vibrate) navigator.vibrate(ms); }catch(e){} },fx:(STATE.rpg.tfx&&STATE.rpg.tfx.fx)||"full"}); M.R=R; try{ if(settings().showZ){ R.setShowZ(true); setTimeout(()=>{ if(M&&M.bZ) M.bZ.setAttribute("aria-pressed","true"); },0); } }catch(e){} root.addEventListener("pointerdown",()=>MRTAC_SFX.unlock(),true); root.addEventListener("keydown",()=>MRTAC_SFX.unlock(),true); M.fl=$("div","tac-float"); M.bLaw=btn("⚖","Obiettivo e leggi",openLaws,"tac-ib law"); M.wd=setInterval(()=>{ try{ if(M&&!M.ended&&M.st&&M.st.over&&!M.st.deploying){ M._ow=(M._ow||0)+1; if(M._ow>=3){ M.ended=true; try{ M.R.skip&&M.R.skip(); }catch(e){} setTimeout(finish,50); } return; } if(M&&M.R&&M.R.busy()&&!M.ended){ M._bw=(M._bw||0)+1; if(M._bw>=6){ M._bw=0; try{ M.R.skip&&M.R.skip(); }catch(e){} setTimeout(()=>{ try{ if(M&&!M.ended&&!M.R.busy()) pump(); }catch(e){} },0); } } else if(M){ M._bw=0; }
  if(!M||M.ended||!M.R||M.aiBusy||M.R.busy()) return; const st=M.st; if(!st||st.over||st.deploying) return; const a=actor(); if(a&&(!a.ally||autoOn())){ const sig=st.turnNo+':'+st.active+':'+a.hp; if(M._wsig===sig){ M._wn=(M._wn||0)+1; } else { M._wsig=sig; M._wn=0; } if(M._wn>=2){ M._wn=0; pump(); } } else { M._wn=0; if(a&&a.ally&&!st.over&&!M.R.busy()&&M.cmd&&!M.cmd.querySelector('.tac-btn:not(.cx)')&&!(M.mode==='face')){ pump(); } } }catch(e){} },1200); M.bAuto=btn("🤖","Auto play: l'IA gioca i tuoi personaggi (tocca per riprendere il controllo)",toggleAuto,"tac-ib"); M.fl.append(M.bAuto,M.bSpeed,M.bZoom,M.bZ=btn("⇅","Mostra le quote di ogni cella (arancio = sopra l'unità attiva, azzurro = sotto)",()=>{ const v=!M.R.getShowZ(); M.R.setShowZ(v); M.bZ.style.borderColor=v?"#ffd36a":""; M.bZ.setAttribute("aria-pressed",v?"true":"false"); try{ STATE.rpg.tsettings=STATE.rpg.tsettings||{}; STATE.rpg.tsettings.showZ=v; persist(); }catch(e){} },"tac-ib"),btn("⟲","Ruota la vista a sinistra (Q)",()=>{M.R.rotate(-1);},"tac-ib"),btn("⟳","Ruota la vista a destra (E)",()=>{M.R.rotate(1);},"tac-ib"),btn("◎","Centra",()=>{M.R.fit();},"tac-ib"),M.bSkip,M.bLaw); M.stage.appendChild(M.fl); R.setSpeed(M.speed); R.onRot=()=>{ if(M&&M.mode==="face"){ setMode("face"); } }; R.setBattle(st); R.setIdle(()=>pump());
  window.MRTAC_SPR_READY=1;
  bindInput(); sizeNow(); updateMarks(); { const mi=M.meta&&M.meta.mission&&C.TAC_MISSIONS.find(m=>m.id===M.meta.mission), o=C.TAC_OBJS[(st.obj||{k:"annienta"}).k]; R.intro(mi?mi.title:(M.meta&&M.meta.depth>=1&&st.obj&&st.obj.k==="boss"?"Il guardiano":"Battaglia"),o?o.name:""); }
  if(typeof ResizeObserver!=="undefined"){ M.ro=new ResizeObserver(()=>sizeNow()); M.ro.observe(M.stage); }
  M.kd=e=>onKey(e); document.addEventListener("keydown",M.kd);
  M.vis=()=>{ if(document.hidden) {} };
  setTimeout(()=>{ sizeNow(); R.fit(); pump(); },30);
  refresh();
}
function teardown(){ if(!M) return; try{ if(M.wd) clearInterval(M.wd); }catch(e){} try{ M.ro&&M.ro.disconnect(); document.removeEventListener("keydown",M.kd); M.R.destroy(); M.root.remove(); }catch(e){} M=null; try{ MRTAC_SFX.music(false); }catch(e){} }
function sizeNow(){ if(!M) return; const r=M.stage.getBoundingClientRect(); if(r.width>50&&r.height>50) M.R.size(r.width,r.height); }
function btn(t,label,fn,cls){ const b=$("button",cls||"tac-btn",t); b.type="button"; if(label) b.setAttribute("aria-label",label); b.onclick=function(e){ MRTAC_SFX.unlock(); MRTAC_SFX.play("ui"); try{ MRTAC_SFX.music(!!M); }catch(_){} return fn.call(this,e); }; return b; }
function actor(){ return C.tacUnit(M.st,M.st.active); }
function actorXY(){ const a=actor(); return a?[a.x,a.y]:[0,0]; }
function isMine(){ const a=actor(); return a&&a.ally&&!M.st.over; }
function toast(t){ const e=$("div","tac-toast",esc(t)); M.stage.appendChild(e); clearTimeout(M.toastT); M.toastT=setTimeout(()=>e.remove(),1800); setTimeout(()=>e.remove(),1800); }
function cycleSpeed(){ M.speed=M.speed===1?2:1; settings().speed=M.speed; M.R.setSpeed(M.speed); M.bSpeed.textContent=M.speed+"×"; persist(); }

/* ---------- coordinatore di turno ---------- */
function exec(cmd){
  if(M.R.busy()||M.ended) return false;
  const r=C.tacDispatch(M.st,cmd);
  if(!r.ok){ toast(r.err||"Azione non valida"); return false; }
  M.R.play(r.events); sfxFor(r.events);
  M.mode="idle"; M.combo=false; M.pend=null; M.sk=null; clearHL(); M.sel=null;
  r.events.forEach(logEv);
  refresh(); M.R.wake();
  if(!M.R.busy()) setTimeout(pump,0);
  return true;
}
function sfxFor(ev){ /* suoni e vibrazione sono ora sincronizzati con le animazioni nel renderer */ }
function nameOf(id){ const u=C.tacUnit(M.st,id); return u?u.name:"?"; }
function logEv(e){
  let t=null;
  if(e.t==="attack"&&e.combo){ t=nameOf(e.id)+" COMBO x"+e.am+" ("+e.ch+" cariche)"+(e.brutal?" CRITICO BRUTALE x5":"")+" su "+nameOf(e.target)+": "+e.dmg+" danni"; if(M) toast("COMBO"+(e.brutal?" BRUTALE":"")+": "+e.dmg+" danni"); }
  else if(e.t==="attack"){ t=nameOf(e.id)+" attacca "+nameOf(e.target)+": "+(e.hit?(e.crit?"CRITICO ":"")+e.dmg+" danni"+(e.facing==="retro"?" (alle spalle)":e.facing==="fianco"?" (di fianco)":""):"mancato"); }
  else if(e.t==="cast") t=nameOf(e.id)+" usa "+e.name+".";
  else if(e.t==="dmg"&&!e.chain) t="  "+nameOf(e.target)+": "+(e.hit?(e.crit?"CRITICO ":"")+e.dmg+" danni":(e.dodged?"schivato":"mancato"));
  else if(e.t==="dmg") t="  Il fulmine salta su "+nameOf(e.target)+": "+e.dmg+" danni";
  else if(e.t==="heal") t="  "+nameOf(e.target)+" recupera "+e.amt+" PF";
  else if(e.t==="dot") t="  "+nameOf(e.id)+" subisce "+e.dmg+" danni ("+e.src+")";
  else if(e.t==="status"&&e.on) t="  "+nameOf(e.id)+": "+e.name;
  else if(e.t==="react") t="  Reazione di "+nameOf(e.id)+": "+e.name;
  else if(e.t==="skip") t="  "+nameOf(e.id)+" salta il turno ("+e.why+")";
  else if(e.t==="ko") t=nameOf(e.id)+(e.crystal?" cade (cristallo: rianimabile per 3 attivazioni).":" cade.");
  else if(e.t==="turn") t="Turno di "+nameOf(e.id);
  else if(e.t==="amm"){ const L=C.TAC_LAWS[e.law]||{name:e.law}; t="⚖ "+nameOf(e.id)+": Ammonizione "+e.n+"/3 ("+L.name+")"; if(M) toast("Ammonizione a "+nameOf(e.id)+": "+L.name); }
  else if(e.t==="condanna"){ t="⚖ "+nameOf(e.id)+" è condannato: salta tre attivazioni."; if(M) toast("Condanna per "+nameOf(e.id)); }
  else if(e.t==="phase"){ t="☠ "+nameOf(e.id)+": "+e.name+(e.say?". «"+e.say+"»":""); if(M){ toast(e.name+(e.say?": "+e.say:"")); M.R.kick(5); MRTAC_SFX.play("phase"); } }
  else if(e.t==="law"){ const L=C.TAC_LAWS[e.law]||{name:e.law}; t="⚖ Nuova legge: "+L.name+". "+(L.rule||""); if(M) toast("Nuova legge: "+L.name); }
  else if(e.t==="reinf"){ t="Rinforzi nemici in arrivo."; if(M) toast("Rinforzi nemici!"); }
  else if(e.t==="potion") t=nameOf(e.id)+" beve una pozione.";
  else if(e.t==="flee") t=nameOf(e.id)+" fugge dal campo.";
  else if(e.t==="round"&&M&&M.st.obj&&M.st.obj.k==="sopravvivi") t="Giro "+e.n+" di "+M.st.obj.n+".";
  if(t){ M.logs=(M.logs||[]); M.logs.unshift(t); if(M.logs.length>40) M.logs.length=40; }
}
function pump(){
  if(!M||M.ended) return;
  if(M.R.busy()) return;
  const st=M.st;
  if(st.deploying){ refresh(); return; }
  if(st.over){ M.ended=true; setTimeout(finish,250); return; }
  const a=actor(); if(!a) return;
  if(!a.ally||autoOn()){
    if(M.aiBusy) return; M.aiBusy=true;
    let ev; try{ ev=C.tacRunAiTurn(st); }catch(err){ console.error('[Mythrender] turno IA interrotto, si passa il turno',err); ev=[]; try{ const w=C.tacDispatch(st,{c:'wait'}); if(w&&w.events) ev=w.events; }catch(e2){ try{ st.units.forEach(u=>{ if(u.id===st.active) u.ct=0; }); }catch(e3){} } }
    ev.forEach(logEv); M.R.play(ev); sfxFor(ev); M.aiBusy=false; refresh(); M.R.wake(); setTimeout(()=>{ if(!M.R.busy()) pump(); },0); return;
  }
  if(M.savedTurn!==st.turnNo){ M.savedTurn=st.turnNo; snapshot(); if(!M.firstTurn){ M.firstTurn=1; } }
  if(M.mode==="busy") M.mode="idle";
  refresh();
  if(M.stage) { const need=[...document.querySelectorAll(".tac-root")]; }
}
function autoOn(){ return !!(STATE.rpg&&STATE.rpg.tacAuto); }
function toggleAuto(){ STATE.rpg.tacAuto=!STATE.rpg.tacAuto; persist(); if(M){ closeModal(); M.mode="idle"; M.pend=null; clearHL(); refresh(); toast(STATE.rpg.tacAuto?"Auto play attivo: l'IA gioca i tuoi personaggi.":"Controllo manuale ripreso."); setTimeout(()=>{ if(M&&!M.R.busy()){ M.aiBusy=false; pump(); } },0); setTimeout(()=>{ if(M&&!M.R.busy()) pump(); },700); } }
function snapshot(){ STATE.rpg.tbattle={v:1,st:clone(M.st),meta:M.meta}; M.tb=STATE.rpg.tbattle; try{persist();}catch(e){} }
function auto(){ if(!isMine()||M.R.busy()) return; const ev=C.tacRunAiTurn(M.st); ev.forEach(logEv); M.R.play(ev); sfxFor(ev); M.mode="idle"; M.pend=null; clearHL(); refresh(); M.R.wake(); }

/* ---------- modalita' di comando ---------- */
function moveInfo(p,tail){ try{ const a=actor(), pv=C.tacMovePreview(M.st,a,M.area,p.x,p.y); if(pv.ok) return esc(C.tacMovePreviewText(pv))+(tail?" · "+esc(tail):""); }catch(e){} return tail||"Percorso mostrato"; }
function rangeInfo(a,sk){ try{ return C.tacRangeText(a,sk); }catch(e){ return ""; } }
function hoverMove(h){ try{ if(!M||M.mode!=="move"||M.pend||!M.area||M.R.busy()) return; const a=actor(); if(!a) return; const k=h?h.x+","+h.y:""; if(M.hvK===k) return; M.hvK=k;
  const pv=h&&M.area.stops.has(k)&&k!==C.tacKey(a.x,a.y)?C.tacMovePreview(M.st,a,M.area,h.x,h.y):null; const n=document.querySelector(".tac-msg");
  if(pv&&pv.ok){ M.R.setPath([[a.x,a.y]].concat(pv.path)); if(n) n.innerHTML=esc(C.tacMovePreviewText(pv)); } else { M.R.setPath(null); if(n) n.textContent="Tocca una cella azzurra per muoverti"; } }catch(e){} }
function clearHL(){ M.R.setHL(null); M.R.setPath(null); M.R.setCursor(null); M.R.setFacingArrows(null); }
function setMode(m){
  M.mode=m; M.pend=null; M.pv=null; M.hvK=null; if(m!=="skill") M.sk=null; clearHL(); const a=actor(), R=M.R;
  if(m==="move"&&a){ const area=C.tacMoveArea(M.st,a), hl=new Map(); area.stops.forEach((c,k)=>{ if(k!==C.tacKey(a.x,a.y)) hl.set(k,1); }); M.area=area; R.setHL(hl); R.centerOn(a.x,a.y); }
  else if(m==="attack"&&a){ const hl=new Map(), map=C.tacMapOf(M.st.mapId); for(let y=0;y<map.h;y++)for(let x=0;x<map.w;x++){ const info=C.tacAttackInfo(M.st,a,{alive:true,team:"?",x,y}); if(info.ok&&!(x===a.x&&y===a.y)) hl.set(x+","+y,2); }
    C.tacAlive(M.st,"e").forEach(d=>{ if(C.tacAttackInfo(M.st,a,d).ok) hl.set(d.x+","+d.y,3); }); M.tgts=C.tacTargetsFrom(M.st,a,a.x,a.y).map(d=>d.id); R.setHL(hl); }
  else if(m==="skill"&&a&&M.sk){ const sk=M.sk, hostile=C.tacIsHostile(sk), hl=new Map(), cells=C.tacRangeCells(M.st,a,sk); M.tcells=new Map();
    cells.forEach(c=>{ const k=c[0]+","+c[1], ck=C.tacSkillCheck(M.st,a,sk,c[0],c[1]); M.tcells.set(k,ck); hl.set(k,ck.ok?(hostile?3:7):2); });
    R.setHL(hl); R.centerOn(a.x,a.y);
    if(sk.range.k==="se"){ const ck=M.tcells.get(a.x+","+a.y); if(ck&&ck.ok){ M.pend={x:a.x,y:a.y}; showArea(); } } }
  else if(m==="face"&&a){ M.sugg=suggestFace(a); const rt=(R.getRot&&R.getRot())|0; const arr=[0,1,2,3].map(f=>({x:a.x,y:a.y,dx:DIRDXY[(f+rt)%4][0],dy:DIRDXY[(f+rt)%4][1],on:M.sugg===f})); R.setFacingArrows(arr); }
  refresh();
}
function cancelMode(){ if(M.mode==="idle") return; setMode("idle"); }
function onTap(h){
  if(!M||M.ended||M.R.busy()) return;
  if(M.st.deploying){ deployTap(h); return; }
  const a=actor();
  if(M.mode==="face"&&isMine()&&h){ if(h.x===a.x&&h.y===a.y) exec({c:"wait",f:M.sugg==null?a.f:M.sugg}); else exec({c:"wait",f:C.tacDirTo(a.x,a.y,h.x,h.y)}); return; }
  if(M.mode==="move"&&isMine()&&h){
    const k=h.x+","+h.y; if(!M.area||!M.area.stops.has(k)||k===C.tacKey(a.x,a.y)){ toast("Cella non raggiungibile"); return; }
    if(M.pend&&M.pend.x===h.x&&M.pend.y===h.y){ exec({c:"move",x:h.x,y:h.y}); return; }
    M.pend={x:h.x,y:h.y}; const path=C.tacPathTo(M.area,a,h.x,h.y); M.R.setPath([[a.x,a.y]].concat(path)); M.R.setCursor(h); refresh(); return;
  }
  if(M.mode==="skill"&&isMine()&&h){
    const k=h.x+","+h.y, ck=M.tcells&&M.tcells.get(k);
    if(!ck){ toast("Fuori portata"); return; } if(!ck.ok){ toast(ck.reason||"Bersaglio non valido"); return; }
    if(M.pend&&M.pend.x===h.x&&M.pend.y===h.y){ confirm(); return; }
    M.pend={x:h.x,y:h.y}; showArea(); refresh(); return;
  }
  if(M.mode==="attack"&&isMine()){
    const d=h&&h.unit; if(!d||d.team===a.team){ if(h) toast("Scegli un nemico"); return; }
    const c=C.tacCalc(M.st,a,d); if(!c.ok){ toast(c.reason); return; }
    if(M.pend&&M.pend.id===d.id){ exec({c:"attack",target:d.id}); return; }
    M.pend={id:d.id}; M.R.setCursor({x:d.x,y:d.y}); refresh(); return;
  }
  /* ispezione */
  M.sel=h&&h.unit?h.unit.id:null; clearHL();
  if(h&&h.unit){ const u=h.unit, area=C.tacMoveArea(M.st,u), hl=new Map(); area.stops.forEach((c,k)=>hl.set(k,u.ally?1:5)); M.R.setHL(hl); M.R.setCursor({x:u.x,y:u.y}); }
  refresh();
}
function onKey(e){
  if(!M||e.ctrlKey||e.metaKey||e.altKey||(e.target&&e.target.tagName==="INPUT")) return; if(M.st.deploying&&!M.modal) return; if(M.modal) { if(e.key==="Escape") closeModal(); return; }
  const k=e.key; const mine=isMine()&&!M.R.busy();
  if(k==="Escape"){ cancelMode(); return; }
  if(!mine) return;
  if(M.mode==="skills"&&/^[1-9]$/.test(k)){ const sk=skillList(actor())[+k-1]; if(sk) pickSkill(sk); return; }
  if(k==="1"){ doMove(); } else if(k==="2"){ doAttack(); } else if(k==="3"){ doSkills(); } else if(k==="4"){ doWait(); } else if(k==="5"){ openStatus(); }
  else if(k==="Enter"||k===" "){ e.preventDefault(); confirm(); }
  else if(k==="q"||k==="Q"||k==="e"||k==="E"){ M.R.rotate(k.toLowerCase()==="e"?1:-1); }
  else if(k.startsWith("Arrow")||"wasdWASD".includes(k)){ e.preventDefault(); moveCursor(k); }
  else if(k==="Tab"){ e.preventDefault(); const l=C.tacAlive(M.st); const i=l.findIndex(u=>u.id===M.sel); M.sel=l[(i+1)%l.length].id; M.R.centerOn(C.tacUnit(M.st,M.sel).x,C.tacUnit(M.st,M.sel).y); refresh(); }
}
function keyDelta(k){ const m0={ArrowUp:[0,-1],w:[0,-1],W:[0,-1],ArrowDown:[0,1],s:[0,1],S:[0,1],ArrowLeft:[-1,0],a:[-1,0],A:[-1,0],ArrowRight:[1,0],d:[1,0],D:[1,0]}[k]; if(!m0) return null; const r=(M.R.getRot&&M.R.getRot())|0, X=m0[0], Y=m0[1];
  return r===0?[X,Y]:r===1?[Y,-X]:r===2?[-X,-Y]:[-Y,X]; }
function moveCursor(k){
  const a=actor(); const cur=M.kcur||{x:a.x,y:a.y}; const m=keyDelta(k); if(!m) return;
  if(M.mode==="face"){ const f=m[1]<0?0:m[0]>0?1:m[1]>0?2:3; exec({c:"wait",f}); return; }
  const map=C.tacMapOf(M.st.mapId), nx=Math.max(0,Math.min(map.w-1,cur.x+m[0])), ny=Math.max(0,Math.min(map.h-1,cur.y+m[1])); M.kcur={x:nx,y:ny};
  M.R.setCursor(M.kcur); M.R.centerOn(nx,ny); onTap({x:nx,y:ny,unit:C.tacAt(M.st,nx,ny)});
}
function confirm(){
  if(M.mode==="face"&&isMine()){ exec({c:"wait",f:M.sugg==null?actor().f:M.sugg}); return; }
  if(M.mode==="move"&&M.pend) exec({c:"move",x:M.pend.x,y:M.pend.y});
  else if(M.mode==="attack"&&M.pend) exec({c:"attack",target:M.pend.id,combo:!!M.combo});
  else if(M.mode==="skill"&&M.pend&&M.sk) exec({c:"skill",id:M.sk.id,x:M.pend.x,y:M.pend.y});
}
function suggestFace(a){ let best=null,bd=1e9; C.tacAlive(M.st,a.team==="a"?"e":"a").forEach(e=>{ const d=Math.abs(e.x-a.x)+Math.abs(e.y-a.y); if(d<bd){ bd=d; best=e; } }); return best?C.tacDirTo(a.x,a.y,best.x,best.y):a.f; }
function doWait(){ if(!isMine()) return; if(M.mode==="face"){ exec({c:"wait",f:M.sugg}); return; } setMode("face"); }
function faceGlyph(f){ const r=(M.R.getRot&&M.R.getRot())|0; return DIRARW[(f+r)%4]; }
function doMove(){ const a=actor(); if(!isMine()) return; if(M.st.turn.moved&&!M.st.turn.acted){ exec({c:"undo"}); return; } if(M.st.turn.moved){ toast("Hai già mosso"); return; } setMode("move"); }
function doCombo(){ if(!isMine()) return; if(M.st.turn.acted){ toast("Hai già agito"); return; } if(!(actor().combo>0)){ toast("Servono uccisioni per caricare la combo"); return; } M.combo=true; setMode("attack"); }
function doAttack(){ M.combo=false; if(!isMine()) return; if(M.st.turn.acted){ toast("Hai già agito"); return; } lawGate(C.tacLawsFor(M.st,actor(),C.tacBasicSkill(actor())),()=>setMode("attack")); }

/* ---------- abilita': elenco, testo, anteprima ---------- */
const STNAME=id=>{ const d=C.TAC_STATUS[id]; return d?d.name:id; };
function skillList(u){ const L=[]; (u.skills||[]).forEach(id=>{ const sk=C.TAC_SKILL_BY_ID[id]||C.TAC_MON_SKILL_BY_ID[id]; if(sk) L.push(sk); }); if(L.length>8){ const ord=Object.keys(C.TAC_JOBS); const w=s=>s.job===u.job?-1:(ord.indexOf(s.job)<0?999:ord.indexOf(s.job)); L.forEach((s,i)=>{ s._o=i; }); L.sort((a,b)=>(w(a)-w(b))||(a._o-b._o)); } return L; }
function rangeText(sk){ const r=sk.range; if(r.k==="se") return "su di sé"; if(r.k==="mischia"||r.k==="dir") return "contatto"; return "portata "+(r.min||1)+"-"+r.max; }
function areaText(sk){ const a=sk.area||{}; const n=({cerchio:"cerchio",croce:"croce",cono:"cono",linea:"linea"})[a.k]; return n?"area "+n+" "+a.r:""; }
function costText(u,sk){ const c=C.tacSkillCost(u,sk); const t=[]; if(c.pt) t.push("PT "+c.pt); if(c.pm) t.push("PM "+c.pm); return t.length?t.join(" · "):"gratis"; }
function skillRow(u,sk,idx,why,onpick){
  const b=$("button","tac-sk"); b.type="button"; if(why) b.disabled=true; b.setAttribute("aria-label",sk.name+", "+costText(u,sk)+", "+rangeText(sk));
  b.innerHTML='<b>'+esc(sk.name)+(idx!=null?'<span class="k">'+(idx+1)+'</span>':'')+'</b><span class="c">'+esc(costText(u,sk))+'</span><span class="d">'+esc([rangeText(sk),areaText(sk)].filter(Boolean).join(" · "))+" · "+esc(sk.desc||"")+'</span>'+(why?'<span class="w">'+esc(why)+'</span>':"");
  b.onclick=onpick; return b;
}
function skillPanel(a){
  const sk=M.sk; let h='<div class="n">'+esc(sk.name)+'</div><div class="s">'+esc(costText(a,sk))+" · "+esc([rangeText(sk),areaText(sk)].filter(Boolean).join(" · "))+'</div>';
  if(!M.pend) return h+'<div class="tac-prev s">'+esc(M.tcells&&[...M.tcells.values()].some(c=>c.ok)?"Tocca una cella evidenziata.":"Nessun bersaglio a portata: muoviti o scegli un'altra abilità.")+'</div>';
  const pv=M.pv; if(!pv||!pv.ok) return h+'<div class="tac-prev">'+esc(pv&&pv.reason||"Bersaglio non valido")+'</div>';
  h+='<div class="tac-prev">';
  const rows=pv.rows||[]; rows.slice(0,4).forEach(r=>{ const c=r.calc, u=r.unit; let t='<span class="row2"><b>'+esc(u.name)+'</b> ';
    if(c.heal) t+='cura <span class="big">'+c.min+'-'+c.max+'</span>';
    else if(sk.pow>0){ t+='<span class="big">'+c.hit+'%</span> · danno <span class="big">'+c.min+'-'+c.max+'</span>'+(c.lethal?' · <b style="color:#ff7a5c">sconfitto</b>':c.mayKill?' · <b style="color:#e8b84a">forse letale</b>':""); if(c.aff!=null&&c.aff!==1) t+=' · <span style="color:'+(c.aff>1?"#9be8a8":"#ff9a86")+'">elem. x'+c.aff+'</span>'; if(c.facing==="retro") t+=' · spalle'; else if(c.facing==="fianco") t+=' · fianco'; }
    if(c.statusId&&sk.pow>0) t+=' · '+esc(STNAME(c.statusId))+' '+c.statusChance+'%'; else if(c.statusId) t+=esc(STNAME(c.statusId))+(c.statusChance<100?' '+c.statusChance+'%':"");
    if(!c.heal&&sk.pow===0&&!c.statusId) t+=esc(sk.desc||"effetto"); h+=t+'</span>'; });
  if(rows.length>4) h+='<span class="row2 s">… e altri '+(rows.length-4)+'</span>';
  if(!rows.length&&pv.dest) h+='<span class="row2">Destinazione: cella scelta</span>';
  return h+'<span class="row2 s">Tocca ancora la cella o CONFERMA</span></div>';
}
function showArea(){
  const a=actor(), sk=M.sk; if(!M.pend||!sk) return;
  const pv=C.tacPreviewSkill(M.st,a,sk,M.pend.x,M.pend.y); M.pv=pv; const hostile=C.tacIsHostile(sk), hl=new Map();
  M.tcells.forEach((ck,k)=>hl.set(k,ck.ok?(hostile?3:7):2));
  if(pv.ok){ (pv.cells||[]).forEach(c=>hl.set(c[0]+","+c[1],hostile?4:7)); (pv.rows||[]).forEach(r=>hl.set(r.unit.x+","+r.unit.y,3)); }
  M.R.setHL(hl); M.R.setCursor({x:M.pend.x,y:M.pend.y});
}
function pickSkill(sk){ const a=actor(); const why=C.tacSkillUsable(M.st,a,sk); if(why){ toast(why); return; } lawGate(C.tacLawsFor(M.st,a,sk),()=>{ M.sk=sk; setMode("skill"); }); }
function lawGate(lw,go){
  if(!lw){ go(); return; } const L=C.TAC_LAWS[lw], card=$("div","tac-card");
  card.innerHTML="<h3>⚖ "+esc(L.name)+"</h3><p>"+esc(L.rule)+"</p><p>Se procedi, chi agisce riceve un'Ammonizione. Con tre Ammonizioni scatta la Condanna: salta tre attivazioni e il grado dell'incarico cala.</p>";
  const row=$("div","row"); row.append(btn("Annulla","Annulla",closeModal,"tac-btn cx"),btn("Procedi comunque","Procedi",()=>{ closeModal(); go(); },"tac-btn")); card.appendChild(row); openModal(card);
}
function doSkills(){ if(!isMine()) return; if(M.st.turn.acted){ toast("Hai già agito"); return; } if(!skillList(actor()).length&&!(M.st.potions>0)){ toast("Nessuna abilità equipaggiata"); return; } setMode("skills"); }

/* ---------- terreno e stato ---------- */
function terrainLines(st,x,y){
  const c=C.tacCell(C.tacMapOf(st.mapId),x,y), t=C.tacTer(st,x,y); if(!c||!t) return null; const L=[];
  L.push("Costo di movimento: "+(t.block?"invalicabile":t.cost)); L.push("Quota: "+c.z);
  if(t.cover==="light") L.push("Copertura leggera: -10% di precisione ai colpi a distanza.");
  if(t.cover==="full") L.push("Copertura totale: blocca la linea di tiro.");
  if(t.evaMod) L.push("Schivata "+(t.evaMod>0?"+":"")+t.evaMod+" per chi vi sta sopra.");
  if(t.conductive) L.push("Conduttore: i fulmini fanno +25% e saltano agli adiacenti.");
  if(t.flammable) L.push("Infiammabile: il fuoco lo incendia.");
  if(t.fire) L.push("In fiamme: 5% PF massimi a fine attivazione.");
  if(t.slide) L.push("Ghiaccio: si scivola di una cella in più.");
  if(t.burn&&!t.fire) L.push("Brucia: "+Math.round(t.burn*100)+"% PF massimi a fine attivazione.");
  if(t.trap) L.push("Trappola: 10% PF e Immobilizzato la prima volta.");
  if(t.gas) L.push("Gas di palude: esplode al fuoco.");
  return {name:t.name,lines:L};
}
function openTerrain(x,y){
  const info=terrainLines(M.st,x,y); if(!info) return; const card=$("div","tac-card"); card.innerHTML="<h3>"+esc(info.name)+"</h3><ul>"+info.lines.map(l=>"<li>"+esc(l)+"</li>").join("")+"</ul>";
  const row=$("div","row"); row.append(btn("Chiudi","Chiudi",closeModal,"tac-btn cx")); card.appendChild(row); openModal(card);
}
function chipsOf(u){
  const out=[]; for(const k in (u.status||{})){ const d=C.TAC_STATUS[k]; out.push('<span class="tac-chip'+(d&&d.good?" g":"")+'">'+esc(d?d.name:k)+" "+u.status[k].dur+"</span>"); }
  if(u.shield>0) out.push('<span class="tac-chip g">Scudo '+u.shield+"</span>"); (u.buffs||[]).forEach(b=>out.push('<span class="tac-chip g">'+esc(b.name||"Potenziamento")+" "+b.dur+"</span>"));
  if(u.furia) out.push('<span class="tac-chip g">Furia</span>'); if(u.immune>0) out.push('<span class="tac-chip">Immune '+u.immune+"</span>");
  return out.length?'<div class="tac-chips">'+out.join("")+"</div>":"";
}
function openStatus(tab){
  const st=M.st, u=C.tacUnit(st,M.sel||st.active); tab=tab||M.tab||"stato"; M.tab=tab; const card=$("div","tac-card");
  const E=C.tacEff(st,u);
  const tabs=$("div","tac-tabs"); [["stato","Stato"],["abil","Abilità"],["eff","Effetti"],["terr","Terreno"]].forEach(([k,t])=>{ const b=btn(t,t,()=>openStatus(k),"tac-tab"+(k===tab?" on":"")); tabs.appendChild(b); });
  let body="";
  if(tab==="stato"){
    body='<table>'+[["PF",u.hp+"/"+u.maxHp],["PM / PT",u.pm+"/"+u.maxPm+" · "+u.pt+"/"+u.maxPt],["Attacco",Math.round(E.atk)],["Magia",Math.round(E.mat)],["Difesa",Math.round(E.def)],["Resistenza",Math.round(E.rsd)],["Velocità",u.spd],["Movimento / Salto",u.mov+" / "+u.jmp],["Critico",Math.round(u.crit)+"%"],["Arma",u.kind==="melee"?"mischia":"portata "+u.rmin+"-"+(u.rmax+(u.rangeAdd||0))],["Famiglia",u.family],["Carica (CT)",Math.round(u.ct)+"/100"]].map(r=>"<tr><td>"+r[0]+"</td><td>"+r[1]+"</td></tr>").join("")+"</table>";
  } else if(tab==="abil"){
    const L=skillList(u); body="<ul>"+L.map(sk=>"<li><b>"+esc(sk.name)+"</b> · "+esc(costText(u,sk))+"<small>"+esc([rangeText(sk),areaText(sk)].filter(Boolean).join(" · "))+" · "+esc(sk.desc||"")+"</small></li>").join("");
    const rea=u.rea&&C.TAC_REA_BY_ID[u.rea]; if(rea) body+="<li><b>Reazione: "+esc(rea.name)+"</b><small>"+esc(rea.desc||"")+"</small></li>";
    (u.pas||[]).forEach(id=>{ const p=C.TAC_PAS_BY_ID[id]; if(p) body+="<li><b>Passiva: "+esc(p.name)+"</b><small>"+esc(p.desc||"")+"</small></li>"; });
    body+="</ul>"; if(!L.length&&!rea) body="<p>Nessuna abilità equipaggiata.</p>";
  } else if(tab==="eff"){
    const ks=Object.keys(u.status||{}); body=ks.length||u.shield>0||(u.buffs||[]).length?"<ul>"+ks.map(k=>{ const d=C.TAC_STATUS[k]||{}; return "<li><b>"+esc(d.name||k)+"</b> · "+u.status[k].dur+" attivazioni<small>"+esc(statusDesc(k))+"</small></li>"; }).join("")+(u.shield>0?"<li><b>Scudo</b> · "+u.shield+" PF assorbiti</li>":"")+(u.buffs||[]).map(b=>"<li><b>"+esc(b.name||"Potenziamento")+"</b> · "+b.dur+" attivazioni</li>").join("")+"</ul>":"<p>Nessun effetto attivo.</p>";
  } else {
    const info=terrainLines(st,u.x,u.y); body=info?"<p><b>"+esc(info.name)+"</b></p><ul>"+info.lines.map(l=>"<li>"+esc(l)+"</li>").join("")+"</ul>":"<p>-</p>";
  }
  card.innerHTML='<h3>'+esc(u.name)+'</h3><p>'+esc(jobName(u))+" · Liv. "+u.level+(u.alive?"":" · KO")+'</p>';
  card.appendChild(tabs); const bd=$("div",null,body); card.appendChild(bd);
  const row=$("div","row"); row.append(btn("Chiudi","Chiudi",closeModal,"tac-btn cx")); card.appendChild(row); openModal(card);
}
function statusDesc(k){ return ({bruciatura:"5% PF massimi a fine attivazione.",veleno:"4% PF massimi a fine attivazione.",sanguinamento:"5% PF massimi dopo ogni movimento.",congelamento:"Salta l'attivazione, poi 2 attivazioni di immunità.",paralisi:"50% di fallire l'azione.",cecita:"-20 precisione.",silenzio:"Niente magie (costo PM).",paura:"Non può avvicinarsi ai nemici.",prono:"Si rialza all'inizio dell'attivazione; -20 schivata.",rallentato:"-3 velocità.",accelerato:"+3 velocità.",debolezza:"-25% attacco.",fragilita:"-20% difesa.",immobile:"Non può muoversi.",marchio:"+20% danni subiti.",provocato:"Deve attaccare chi lo ha provocato.",rigenerazione:"+5% PF massimi a ogni attivazione.",benedizione:"+15% a danni e cure."})[k]||""; }

/* ---------- aggiornamento interfaccia ---------- */
function bars(u,pred){ const f=Math.max(0,u.hp/u.maxHp); let h='<div class="tac-bar"><i style="width:'+Math.round(f*100)+'%"></i>'; if(pred!=null){ const nf=Math.max(0,(u.hp-pred)/u.maxHp); h='<div class="tac-bar"><i style="width:'+Math.round(nf*100)+'%"></i><u style="left:'+Math.round(nf*100)+'%;width:'+Math.round((f-nf)*100)+'%"></u>'; } return h+"</div>"; }
function jobName(u){ return u.ally?((C.TAC_JOBS[u.job]||{}).name||u.job):(u.boss?"Guardiano":u.elite?"Elite":u.family); }
function actChips(u){ const st=M.st; if(!st||st.active!==u.id||!st.turn) return ""; const T=st.turn; return '<div class="tac-act"><span class="'+(T.moved?"sp":"rd")+'">'+(T.moved?"✕ Mov. usato":"✓ Mov. libero")+'</span><span class="'+(T.acted?"sp":"rd")+'">'+(T.acted?"✕ Azione usata":"✓ Azione libera")+'</span></div>'; }
function unitCard(u,extra){
  const a=actor(); const p=$("div","tac-pt"); p.appendChild(portraitOf(u));
  const ii=$("div","tac-ii"); ii.innerHTML='<div class="n">'+esc(u.name)+'</div><div class="s">'+esc(jobName(u))+" · Liv. "+u.level+(u.alive?"":" · KO")+" · "+DIRN[u.f]+"</div>"+bars(u)+'<div class="s">PF '+u.hp+"/"+u.maxHp+(extra||"")+'</div><div class="tac-res"><span class="pm">PM '+u.pm+"/"+u.maxPm+'</span><span class="pt">PT '+u.pt+"/"+u.maxPt+"</span></div>"+actChips(u)+chipsOf(u);
  return [p,ii];
}
function portraitOf(u){ const c=document.createElement("canvas"); c.width=40; c.height=40; const g=c.getContext("2d"); g.imageSmoothingEnabled=false; const p=M.portraits[u.id]||(M.portraits[u.id]=MRTAC_SPR.portrait(u,40)); c.width=c.height=p.width; g.imageSmoothingEnabled=true; g.drawImage(p,0,0); return c; }
function previewHtml(a,d,c){
  const tags=[]; if(c.facing==="retro") tags.push('<span class="tag g">Alle spalle +25% danno, +20 prec.</span>'); else if(c.facing==="fianco") tags.push('<span class="tag g">Fianco +10 prec.</span>');
  if(c.hh.hit) tags.push('<span class="tag g">Quota +'+c.hh.hit+'%</span>'); if(c.cover) tags.push('<span class="tag r">Copertura '+c.cover+'</span>'); if(c.aff!=null&&c.aff!==1) tags.push('<span class="tag '+(c.aff>1?"g":"r")+'">Elemento x'+c.aff+'</span>');
  return '<div class="tac-prev"><span class="big">Colpisci '+c.hit+'%</span> · Danno <span class="big">'+c.min+"-"+c.max+"</span>"+(c.lethal?' · <b style="color:#ff7a5c">Sconfitto!</b>':c.mayKill?' · <b style="color:#e8b84a">Forse letale</b>':"")+'<br><span class="s" style="color:#b8a888">Critico '+c.crit+"% ("+c.critMin+"-"+c.critMax+")</span><br>"+tags.join("")+"</div>";
}
function badgeList(){
  const st=M.st, a=actor(); if(!a||!isMine()||st.over||st.deploying) return null; const out=[];
  const tagOf=c=>c.facing==="retro"?{t:"ALLE SPALLE",c:"#D9BC7E"}:c.facing==="fianco"?{t:"FIANCO",c:"#7194B5"}:(c.hh&&c.hh.hit?{t:"DALL'ALTO",c:"#7194B5"}:null);
  const mkB=(d,c,sel)=>{ const tg=tagOf(c); return {id:d.id,pct:c.hit,l1:c.hit+"%"+(c.lethal?" ☠":""),l2:c.min+"-"+c.max,l3:tg?tg.t:(c.lethal?"LETALE":(c.mayKill?"FORSE LETALE":"")),tagCol:tg?tg.c:"#C45C54",lethal:!!c.lethal,sel:!!sel}; };
  if(M.mode==="attack"&&M.tgts){ M.tgts.forEach(id=>{ const d=C.tacUnit(st,id); if(!d||!d.alive) return; const c=C.tacCalc(st,a,d); if(c.ok) out.push(mkB(d,c,M.pend&&M.pend.id===id)); }); }
  else if(M.mode==="skill"&&M.sk&&M.pv&&M.pv.ok&&M.pend){ (M.pv.rows||[]).forEach(r=>{ const c=r.calc; if(!c) return; if(c.heal) out.push({id:r.unit.id,kind:"heal",l1:"+"+c.min+"-"+c.max,l2:"",l3:"",sel:true}); else if(M.sk.pow>0) out.push(mkB(r.unit,c,true)); }); }
  return out.length?out:null;
}
function updateBadges(){ try{ M.R.setBadges&&M.R.setBadges(badgeList()); }catch(e){} }
function ctTicks(st,n){ try{ const c=C.tacAlive(st).map(u=>({id:u.id,ct:u.id===st.active?u.ct-100:u.ct,spd:u.spd,cAgi:u.cAgi,ally:u.ally,ref:u})); const out=[]; let T=0; for(let i=0;i<n;i++){ const probe=c[0], c0=probe.ct; const a=C.tacNextActor(c); T+=(probe.ct-c0)/(probe.spd||1); out.push(Math.max(0,Math.round(T))); a.ct-=100; } return out; }catch(e){ return []; } }
function refresh(){ 
  if(!M) return; const st=M.st, a=actor(), mine=isMine(), busy=M.R.busy();
  const map=C.TAC_MAPS[st.mapId];
  M.title.innerHTML=(M.meta&&M.meta.mission?"Incarico":"Battaglia Tattica")+"<small>"+esc(map.name)+" · "+(st.deploying?"Schieramento":"Giro "+((st.round||0)+1))+" · "+esc(C.tacObjText(st))+((st.ammTot)?" · Ammonizioni "+st.ammTot:"")+"</small>";
  if(M.bLaw){ const bd=M.bLaw.querySelector(".bd"); if(st.ammTot){ if(bd) bd.textContent=st.ammTot; else M.bLaw.appendChild($("span","bd",String(st.ammTot))); } else if(bd) bd.remove(); }
  M.bSpeed.textContent=M.speed+"×"; if(M.bAuto){ M.bAuto.classList.toggle("on",autoOn()); M.bAuto.setAttribute("aria-pressed",autoOn()?"true":"false"); M.bAuto.style.outline=autoOn()?"2px solid #ffd36a":""; M.bAuto.style.background=autoOn()?"rgba(255,211,106,.28)":""; }
  /* barra CT */
  const fd=C.tacForecastDetail(C.tacAlive(st).map(u=>Object.assign({},u,{ct:u.id===st.active?u.ct-100:u.ct})),7,st.active), fc=fd.map(x=>x.u);
  let seq=a?[a].concat(fc.map(x=>C.tacUnit(st,x.id))):fc.map(x=>C.tacUnit(st,x.id));
  if(st.over) seq=[]; else if(C.tacAlive(st).length<=1) seq=C.tacAlive(st).slice(0,1);
  M.ct.innerHTML=""; M.left.innerHTML="";
  const tk=fd.map(x=>Math.max(0,Math.round(x.t))); const off=a?1:0; const arrow=i=>{ const d=fd[i-off]; if(!d) return ""; return d.spd>d.base+0.001?"↑":(d.spd<d.base-0.001?"↓":""); };
  seq.forEach((u,i)=>{ if(!u) return; const mk=()=>{ const b=$("button","tac-ctu"+(u.ally?"":" e")+(i===0?" first":"")); b.type="button"; const dl=(a&&i===0)?"ora":("tra "+(tk[i-off]|0)+" tick"); b.setAttribute("aria-label",u.name+" "+u.hp+"/"+u.maxHp+", "+dl); b.title=u.name+" · "+dl+" · carica "+Math.max(0,Math.min(99,Math.floor(u.ct)))+(arrow(i)==="↑"?" · velocità aumentata":(arrow(i)==="↓"?" · velocità ridotta":"")); b.appendChild(portraitOf(u)); if(!st.deploying) b.appendChild($("b",null,(a&&i===0)?"▶":"+"+(tk[i-off]|0)+arrow(i))); const bar=$("i"); bar.style.width=Math.round(100*u.hp/u.maxHp)+"%"; b.appendChild(bar); b.onclick=()=>{ M.sel=u.id; M.R.centerOn(u.x,u.y); refresh(); }; return b; };
    M.ct.appendChild(mk()); const l=mk(); const sp=$("span",null,esc(u.name)); l.appendChild(sp); M.left.appendChild(l); });
  /* pannello unita' / anteprima */
  const hv=(!M.sel&&!M.pend&&M.hoverU&&!busy)?C.tacUnit(st,M.hoverU):null;
  const target=M.sel?C.tacUnit(st,M.sel):((hv&&hv.alive&&M.mode!=="skill")?hv:a);
  const mk=()=>{ if(M.mode==="skill"&&M.sk&&a){ const x=unitCard(a); x[1].innerHTML=skillPanel(a); return x; }
    if(M.mode==="attack"&&M.pend&&a){ const d=C.tacUnit(st,M.pend.id), c=C.tacCalc(st,a,d), x=unitCard(d); x[1].innerHTML='<div class="n">'+esc(d.name)+"</div>"+bars(d,c.lethal?d.hp:Math.round((c.min+c.max)/2))+previewHtml(a,d,c); return x; }
    if(M.mode==="attack"&&!M.pend&&a&&hv&&hv.alive&&hv.team!==a.team){ const c=C.tacCalc(st,a,hv); if(c.ok){ const x=unitCard(hv); x[1].innerHTML='<div class="n">'+esc(hv.name)+"</div>"+bars(hv,c.lethal?hv.hp:Math.round((c.min+c.max)/2))+previewHtml(a,hv,c); return x; } }
    return target?unitCard(target,target.id===st.active&&st.turn&&(st.turn.moved||st.turn.acted)?(" · "+(st.turn.moved?"mosso ":"")+(st.turn.acted?"agito":"")):""):[]; };
  [M.info,M.info2].forEach(i=>{ i.innerHTML=""; i.append(...mk()); });
  M.log.innerHTML=(M.logs||[]).map(esc).join("<br>");
  /* comandi */
  updateBadges();
  const cm=M.cmd; cm.innerHTML=""; const T=st.turn;
  const B=(t,sub,fn,o)=>{ const b=btn(t+(sub?"<span>"+sub+"</span>":""),t.replace(/<[^>]+>/g,""),fn,"tac-btn"+(o&&o.cls?" "+o.cls:"")); if(o&&o.dis) b.disabled=true; if(o&&o.on) b.classList.add("on"); cm.appendChild(b); return b; };
  if(st.deploying){ deployCmd(cm,B); }
  else if(st.over){ const m=$("div","tac-msg",st.over==="victory"?"Vittoria!":"Sconfitta..."); cm.appendChild(m); }
  else if(!mine||busy){ cm.appendChild($("div","tac-msg",busy?"…":(a&&!a.ally?"Turno nemico: "+esc(a.name):"…"))); const b=btn("Salta","Salta",()=>M.R.skip(),"tac-btn cx"); b.style.gridColumn="1/-1"; b.style.minHeight="44px"; if(!busy) b.style.display="none"; cm.appendChild(b); }
  else if(M.mode==="face"){
    cm.appendChild($("div","tac-msg","Dove guarda "+esc(a.name)+"? Fianco e spalle subiscono di più. ★ = verso il nemico più vicino (Invio)"));
    [0,1,2,3].forEach(f=>{ const b=B(faceGlyph(f),DIRN[f]+(M.sugg===f?" ★":""),()=>exec({c:"wait",f}),{on:M.sugg===f}); b.style.minHeight="56px"; b.style.fontSize="22px"; });
    B("Annulla","",()=>setMode("idle"),{cls:"cx"});
  }
  else if(M.mode==="skills"){
    cm.appendChild($("div","tac-msg","Scegli un'abilità (tasti 1-3)")); const box=$("div","tac-sks"); const L=skillList(a); let lastJ=null;
    L.forEach((sk,i)=>{ if(L.length>8&&sk.job!==lastJ){ lastJ=sk.job; const J=C.TAC_JOBS[sk.job]; if(J) box.appendChild($("div","tac-grp",esc(J.name)+(sk.job===a.job?" (in uso)":""))); } const why=C.tacSkillUsable(st,a,sk), row=skillRow(a,sk,i,why,()=>pickSkill(sk)), lw=C.tacLawsFor(st,a,sk); if(lw){ row.classList.add("seal"); row.insertAdjacentHTML("beforeend",'<span class="w seal">⚖ '+esc(C.TAC_LAWS[lw].seal)+': Ammonizione</span>'); } box.appendChild(row); });
    if(st.potions>0){ const pr=$("button","tac-sk"); pr.type="button"; const lw=C.tacLawsFor(st,a,{potion:true,fam:"supp",pow:0}); pr.disabled=a.hp>=a.maxHp; pr.innerHTML='<b>Pozione ('+st.potions+')</b><span class="c">gratis</span><span class="d">Cura il 35% dei PF massimi di chi la usa. Conta come azione.</span>'+(lw?'<span class="w seal">⚖ '+esc(C.TAC_LAWS[lw].seal)+': Ammonizione</span>':""); if(lw) pr.classList.add("seal"); pr.onclick=()=>lawGate(lw,()=>exec({c:"potion"})); box.appendChild(pr); }
    if(L.length>12){ const q=$("input","tac-q"); q.type="search"; q.placeholder="Cerca fra "+L.length+" abilità"; q.value=M.sq||""; q.setAttribute("aria-label","Cerca abilità");
      const ap=()=>{ M.sq=q.value; const t=q.value.trim().toLowerCase(); let g=null,vis=0; [].slice.call(box.children).forEach(ch=>{ if(ch.classList.contains("tac-grp")){ if(g) g.style.display=(vis||!t)?"":"none"; g=ch; vis=0; return; } const ok=!t||ch.textContent.toLowerCase().indexOf(t)>=0; ch.style.display=ok?"":"none"; if(ok) vis++; }); if(g) g.style.display=(vis||!t)?"":"none"; };
      q.oninput=ap; cm.appendChild(q); setTimeout(ap,0); }
    cm.appendChild(box);
    const c=B("Indietro","",()=>setMode("idle"),{cls:"cx"}); c.style.gridColumn="1/-1"; c.style.minHeight="48px";
  }
  else if(M.mode==="skill"){
    const mg=$("div","tac-msg"); mg.innerHTML=M.pend?"<b>"+esc(M.sk.name)+"</b>: conferma o scegli un'altra cella · "+esc(rangeInfo(a,M.sk)):"<b>"+esc(M.sk.name)+"</b>: tocca una cella evidenziata · "+esc(rangeInfo(a,M.sk)); cm.appendChild(mg);
    B("Indietro","",()=>setMode("skills"),{cls:"cx wide"}); B("CONFERMA","",()=>confirm(),{cls:"ok",dis:!M.pend});
  }
  else if(M.mode==="move"||M.mode==="attack"){
    const msg=M.mode==="move"?(M.pend?moveInfo(M.pend,"Conferma o scegli un'altra cella"):"Tocca una cella azzurra per muoverti"):(M.pend?(M.combo?"Conferma la COMBO o scegli un altro bersaglio":"Conferma l'attacco o scegli un altro bersaglio"):(M.tgts&&M.tgts.length?"Tocca un nemico evidenziato":"Nessun nemico a portata: muoviti o attendi"));
    cm.appendChild($("div","tac-msg",msg));
    B("Annulla","",()=>setMode("idle"),{cls:"cx wide"}); B("CONFERMA","",()=>confirm(),{cls:"ok",dis:!M.pend});
  }
  else {
    const canUndo=T.moved&&!T.acted;
    B(canUndo?"↩ Annulla":"Muovi",canUndo?"movimento":"MOV "+a.mov+" · SAL "+a.jmp,doMove,{dis:T.moved&&T.acted||(T.moved&&!canUndo)});
    B("Attacca",a.kind==="melee"?"mischia":"portata "+(a.rmin)+"-"+(a.rmax+(a.rangeAdd||0)),doAttack,{dis:T.acted});
    const nu=skillList(a).filter(sk=>!C.tacSkillUsable(st,a,sk)).length;
    B("Abilità",T.acted?"":(nu+"/"+skillList(a).length+" usabili"+(st.potions>0?" · 🧪"+st.potions:"")),doSkills,{dis:T.acted||(!skillList(a).length&&!(st.potions>0))});
    { const ci=C.tacComboInfo(st,a); B("Combo",ci.ch+"/10 · x"+ci.mult+(ci.brutal?" BRUTALE":""),doCombo,{dis:T.acted||!ci.ch,on:ci.brutal}); }
    B("Attendi","scegli direzione"+((!T.moved&&!T.acted)?" · +PT/PM":""),doWait);
    B("Stato","",()=>openStatus(),{cls:"cx"});
    if(T.moved&&T.acted){ /* tutto fatto: invita a scegliere la direzione */ cm.children[3].classList.add("on"); }
  }
}

/* ---------- schieramento, obiettivo e leggi ---------- */
function updateMarks(){ if(!M) return; const m=new Map(), st=M.st, o=st.obj||{}; C.tacObjCells(o).forEach(c=>m.set(c[0]+","+c[1],o.k==="conquista"?8:9)); if(st.deploying) C.tacDeployCells(st).forEach(c=>m.set(c[0]+","+c[1],10)); M.R.setMarks(m); }
function syncAll(){ M.st.units.forEach(u=>M.R.syncUnit(u)); M.R.wake(); }
function deployTap(h){
  if(!h) return; const st=M.st, cells=C.tacDeployCells(st), inDep=(x,y)=>cells.some(c=>c[0]===x&&c[1]===y);
  const u=h.unit;
  if(u&&u.team==="a"&&!u.vip){
    if(M.dsel&&M.dsel!==u.id&&inDep(u.x,u.y)){ if(C.tacDeployMove(st,M.dsel,u.x,u.y)){ syncAll(); snapshot(); } M.dsel=null; M.sel=null; clearHL(); refresh(); return; }
    M.dsel=(M.dsel===u.id)?null:u.id; M.sel=M.dsel; M.R.setCursor(M.dsel?{x:u.x,y:u.y}:null); refresh(); return; }
  if(u){ M.sel=u.id; refresh(); return; }
  if(M.dsel){ if(!inDep(h.x,h.y)){ toast("Scegli una cella evidenziata di blu"); return; } if(C.tacDeployMove(st,M.dsel,h.x,h.y)){ syncAll(); snapshot(); M.R.setCursor({x:h.x,y:h.y}); } M.dsel=null; refresh(); return; }
  toast("Tocca prima uno dei tuoi personaggi");
}
function deployCmd(cm,B){
  const mg=$("div","tac-dep","<b>Schieramento.</b> Tocca un tuo personaggio e poi una cella blu per spostarlo; tocca due alleati per scambiarli. Le celle blu sono la zona di schieramento. I PF qui hanno una scala più ampia: la salute in percentuale non cambia.<br><b>Obiettivo:</b> "+esc(C.TAC_OBJS[(M.st.obj||{k:"annienta"}).k].name)+". <b>Leggi:</b> "+((M.st.laws||[]).length?(M.st.laws||[]).map(id=>esc(C.TAC_LAWS[id].name+" ("+C.TAC_LAWS[id].seal+")")).join(", "):"nessuna")+".");
  cm.appendChild(mg);
  B("Schiera in auto","",()=>{ C.tacDeployAuto(M.st); M.dsel=null; syncAll(); snapshot(); refresh(); },{cls:"cx"});
  B("Obiettivo e leggi","",()=>openLaws(),{cls:"cx"});
  B("Ritirata","",()=>{ if(!window.confirm("Rinunci alla battaglia?")) return; retreat(); },{cls:"cx"});
  B("INIZIA","",()=>{ const ev=C.tacDeployEnd(M.st); M.dsel=null; M.sel=null; clearHL(); updateMarks(); syncAll(); ev.forEach(logEv); M.R.play(ev); snapshot(); refresh(); M.R.wake(); setTimeout(pump,0); },{cls:"ok"});
}
function openLaws(){
  if(!M) return; const st=M.st, o=st.obj||{k:"annienta"}, D0=C.TAC_OBJS[o.k]||C.TAC_OBJS.annienta, card=$("div","tac-card");
  let h="<h3>"+D0.icon+" "+esc(D0.name)+"</h3><p>"+esc(D0.long)+"</p><p><b>"+esc(C.tacObjText(st))+"</b></p><h3>Leggi dei Custodi</h3>";
  const laws=st.laws||[];
  if(!laws.length) h+="<p>Nessuna legge in vigore.</p>"; else h+="<ul>"+laws.map(id=>{ const L=C.TAC_LAWS[id]||{name:id,rule:"",why:""}; return "<li><b>⚖ "+esc(L.name)+"</b>"+((st.lawViol&&st.lawViol[id])?" (violata)":"")+"<small>"+esc(L.rule)+" "+esc(L.why)+"</small></li>"; }).join("")+"</ul>";
  h+="<p>Violare una legge dà un'Ammonizione a chi agisce. Con tre Ammonizioni scatta la Condanna: l'unità salta tre attivazioni e il grado cala. Ogni legge rispettata dà fino al 5% di premi in più (massimo 20%). Con un'Ammonizione i PE calano del 10%, con due l'oro del 25%.</p>";
  const am=st.units.filter(u=>u.team==="a"&&!u.vip&&(u.amm||u.cond)); if(am.length) h+="<ul>"+am.map(u=>"<li>"+esc(u.name)+": Ammonizioni "+(u.amm||0)+"/3"+(u.cond?" · condannato per "+u.cond+" attivazioni":"")+"</li>").join("")+"</ul>";
  card.innerHTML=h; const row=$("div","row"); row.appendChild(btn("Chiudi","Chiudi",closeModal,"tac-btn")); card.appendChild(row); openModal(card);
}

/* ---------- finestre ---------- */
function openModal(card){ closeModal(); const m=$("div","tac-modal"); m.appendChild(card); m.addEventListener("pointerdown",e=>{ if(e.target===m) closeModal(); }); M.root.appendChild(m); M.modal=m; }
function closeModal(){ if(M&&M.modal){ M.modal.remove(); M.modal=null; } }
function openMenu(){
  const card=$("div","tac-card"); card.innerHTML="<h3>Battaglia Tattica</h3><p>Muovi (1), Attacca (2), Abilità (3), Attendi (4), Stato (5). Tieni premuto su una cella per leggere il terreno. Dai fianchi +10 precisione, alle spalle +25% danno e +20 precisione, dall'alto fino a +15%. Tocca due volte la stessa cella o usa CONFERMA. Rotella/pizzica per lo zoom, trascina per spostare la vista.</p>";
  const row=$("div","row");
  row.append(btn("Auto (questa unità)","Auto",()=>{closeModal();auto();},"tac-btn cx"),
    btn(rpgSfxOn()?"Audio: sì":"Audio: no","Audio",()=>{ STATE.rpg.sfxOn=!rpgSfxOn(); persist(); closeModal(); },"tac-btn cx"),
    btn((STATE.rpg.tfx&&STATE.rpg.tfx.fx==="low")?"Effetti: ridotti":"Effetti: pieni","Effetti",()=>{ const t=tfxS(); t.fx=t.fx==="low"?"full":"low"; M.R.setFx(t.fx); persist(); closeModal(); },"tac-btn cx"),
    btn((STATE.rpg.tfx&&STATE.rpg.tfx.music===true)?"Musica: sì":"Musica: no","Musica",()=>{ const t=tfxS(); t.music=!t.music; persist(); try{ MRTAC_SFX.music(!!t.music); }catch(e){} closeModal(); },"tac-btn cx"),
    btn("Obiettivo e leggi","Obiettivo",()=>{ closeModal(); openLaws(); },"tac-btn cx"),
    btn("Ritirata","Ritirata",()=>{ if(!window.confirm("Ti ritiri dalla battaglia? Perdi il 10% dell'oro e nessuna ricompensa."+(M.meta&&M.meta.mission?" L'incarico resta disponibile.":" I nemici restano sulla mappa."))) return; retreat(); },"tac-btn cx"),
    btn("Continua","Continua",closeModal,"tac-btn"));
  const vr=$("div","tac-vol"); const lab=$("label",null,"Volume degli effetti"); const rg=$("input"); rg.type="range"; rg.min="0"; rg.max="100"; rg.step="5"; rg.value=String(Math.round(((STATE.rpg.tfx&&typeof STATE.rpg.tfx.vol==="number")?STATE.rpg.tfx.vol:0.7)*100)); rg.setAttribute("aria-label","Volume degli effetti sonori");
  rg.oninput=()=>{ tfxS().vol=(+rg.value)/100; }; rg.onchange=()=>{ tfxS().vol=(+rg.value)/100; persist(); MRTAC_SFX.unlock(); MRTAC_SFX.play("hit"); };
  vr.append(lab,rg); card.appendChild(vr); card.appendChild(row); openModal(card);
}
function tfxS(){ const r=STATE.rpg; if(!r.tfx||typeof r.tfx!=="object") r.tfx={sfx:true,vol:0.7,fx:"full"}; return r.tfx; }

/* ---------- input (Pointer Events) ---------- */
function bindInput(){
  const el=M.stage, P=new Map(); let down=null, pan=false, lp=0, pinch=0;
  const rel=e=>{ const r=el.getBoundingClientRect(); return {x:e.clientX-r.left,y:e.clientY-r.top}; };
  el.addEventListener("pointerdown",e=>{ if(M.modal) return; el.setPointerCapture&&el.setPointerCapture(e.pointerId); P.set(e.pointerId,rel(e)); if(P.size===1){ down={p:rel(e),t:Date.now(),moved:false}; pan=false; clearTimeout(lp); lp=setTimeout(()=>{ if(down&&!down.moved){ down.long=true; const h=M.R.hit(down.p.x,down.p.y); if(h&&h.unit){ M.sel=h.unit.id; refresh(); openStatus(); } else if(h){ openTerrain(h.x,h.y); } } },450); } else if(P.size===2){ const v=[...P.values()]; pinch=Math.hypot(v[0].x-v[1].x,v[0].y-v[1].y); down=null; clearTimeout(lp); } });
  el.addEventListener("pointermove",e=>{ const p=rel(e); if(!P.has(e.pointerId)){ if(e.pointerType==="mouse"&&M&&!M.R.busy()){ const h=M.R.hit(p.x,p.y); if(h){ M.hover=h; if(M.mode==="idle"&&!M.pend) M.R.setCursor({x:h.x,y:h.y}); if(M.mode==="move") hoverMove(h); if(M.hoverU!==(h.unit&&h.unit.id)){ M.hoverU=h.unit&&h.unit.id; if(!M.modal&&!M.st.deploying) refresh(); } } } return; }
    const prev=P.get(e.pointerId); P.set(e.pointerId,p);
    if(P.size===2&&pinch){ const v=[...P.values()], d=Math.hypot(v[0].x-v[1].x,v[0].y-v[1].y); if(d/pinch>1.35){ pinch=d; M.R.setZoom(Math.min(3,M.R.getS()+1)); } else if(d/pinch<0.74){ pinch=d; M.R.setZoom(Math.max(1,M.R.getS()-1)); } return; }
    if(down){ const dx=p.x-down.p.x, dy=p.y-down.p.y; if(!pan&&Math.hypot(dx,dy)>8){ pan=true; down.moved=true; clearTimeout(lp); } if(pan){ M.R.panBy(p.x-prev.x,p.y-prev.y); } } });
  const up=e=>{ const had=P.has(e.pointerId); P.delete(e.pointerId); clearTimeout(lp); if(!had) return; if(P.size===0){ pinch=0; if(down&&!down.moved&&!down.long&&e.type==="pointerup"){ const h=M.R.hit(down.p.x,down.p.y); onTap(h); } down=null; pan=false; } };
  el.addEventListener("pointerup",up); el.addEventListener("pointercancel",up);
  el.addEventListener("wheel",e=>{ e.preventDefault(); if(e.deltaY<0) M.R.setZoom(Math.min(3,M.R.getS()+1)); else M.R.setZoom(Math.max(1,M.R.getS()-1)); },{passive:false});
  el.addEventListener("contextmenu",e=>e.preventDefault());
  el.addEventListener("pointerleave",e=>{ if(e.pointerType==="mouse"&&M&&M.hoverU){ M.hoverU=null; if(!M.modal) refresh(); } });
}

/* ---------- Compagnia, Mestieri, Reclute (schermata «company») ---------- */
const gtoast=t=>{ try{ if(typeof window.toast==="function") window.toast(t); }catch(e){} };
let coTab="compagnia", coSel="hero", coPick=null, coRoot=null, coTimer=0;
function comp(){ const h=rpgHero(); if(!h.company) h.company={m:[],dep:[]}; return h.company; }
function deployed(){ const c=comp(); return (c.dep||[]).map(id=>c.m.find(m=>m.id===id)).filter(m=>m&&!(m.away>Date.now())).slice(0,5); }
function charOf(id){ if(id==="hero") return rpgHero(); return comp().m.find(m=>m.id===id)||null; }
function jobOfChar(ch){ return (ch.tac&&ch.tac.job)||C.TAC_CLASS_TO_JOB[ch.klass]||"guerriero"; }
function jobLvOf(ch){ return (ch.tac&&ch.tac.jobLv&&ch.tac.jobLv[jobOfChar(ch)])||1; }
function recruitCost(n,lv){ const base=C.TAC_RECRUIT_COSTS[Math.min(n,C.TAC_RECRUIT_COSTS.length-1)]; return Math.round(base*(1+Math.max(0,lv-1)*0.04)); }
function recruitPool(){
  const h=rpgHero(), now=Date.now(); let p=h.recruits; const ms=(typeof RPG_SHOP_RESTOCK_MS!=="undefined")?RPG_SHOP_RESTOCK_MS:15*60*1000;
  if(!p||!p.list||!p.list.length||now-p.ts>=ms){ const seed=(Math.random()*4294967296)>>>0; p={ts:now,seed,list:[0,1,2].map(i=>C.tacGenRecruit(seed+i*7919,Math.max(1,h.level-1),null))}; h.recruits=p; try{persist();}catch(e){} }
  return p;
}
function healCompany(){ try{ const c=rpgHero().company; if(c) c.m.forEach(m=>{ m.hp=0; }); }catch(e){} }
function portraitFor(ch){ try{ if(typeof rpgPortraitSvg==="function"&&ch&&ch.race&&ch.klass&&typeof RPG_CLASSES!=="undefined"&&RPG_CLASSES[ch.klass]){ const w=rpgPortraitSvg(ch.race,ch.klass,44,ch.gender||(typeof rpgHeroGender==="function"?rpgHeroGender(ch):undefined)); w.classList.add("tac-co-art"); return w; } }catch(e){} try{ return MRTAC_SPR.portrait({sprite:"hero",klass:ch.klass,race:ch.race,name:ch.name,gregario:false},44); }catch(e){ return document.createElement("canvas"); } }
function abName(id){ const a=C.tacAbility(id); return a?a.name:id; }
function coBtn(t,fn,cls,dis){ const b=$("button","b"+(cls?" "+cls:""),t); b.type="button"; if(dis) b.disabled=true; b.onclick=fn; return b; }
function coRedraw(){ if(!coRoot) return; const keep=coRoot.parentNode&&coRoot.parentNode.scrollTop; coRoot.innerHTML=""; coBuild(coRoot); }
function coHead(ch,sub){ const hd=$("div","head"); hd.appendChild(portraitFor(ch)); const t=$("div","t"); t.innerHTML='<div class="n">'+esc(ch.name)+'</div><div class="s">'+esc(sub)+'</div>'; hd.appendChild(t); return hd; }
function xpBar(cur,need,cls){ const b=$("div","bar"+(cls?" "+cls:"")); const i=$("i"); i.style.width=Math.max(2,Math.min(100,Math.round(100*cur/Math.max(1,need))))+"%"; b.appendChild(i); return b; }
function coTabs(root){
  const t=$("div","tac-tabs"); [["compagnia","Compagnia"],["mestieri","Mestieri"],["padronanza","Padronanza"],["equip","Equipaggio"],["spedizioni","Spedizioni"],["mondo","Mondo"],["emporio","Emporio"],["reclute","Reclute"]].forEach(([k,n])=>{ const b=$("button","tac-tab"+(k===coTab?" on":""),n); b.type="button"; b.onclick=()=>{ coTab=k; coPick=null; coRedraw(); }; t.appendChild(b); }); root.appendChild(t);
}
function coCompagnia(root){
  const h=rpgHero(), c=comp(), jn=j=>C.TAC_JOBS[j].name;
  root.appendChild($("h3",null,"Il tuo eroe"));
  { const card=$("div","card"); card.appendChild(coHead(h,jn(jobOfChar(h))+" liv. "+jobLvOf(h)+" · Liv. "+h.level+" · "+C.TAC_JOBS[jobOfChar(h)].role));
    const tac=h.tac; if(tac){ const j=jobOfChar(h), lv=jobLvOf(h), x0=C.tacJobXpToReach(lv), x1=C.tacJobXpToReach(lv+1); const p=$("div","muted","Mestiere: "+(lv>=20?"massimo":(((tac.jobXp[j]||0)-x0)+"/"+(x1-x0)+" PA"))); card.appendChild(p); if(lv<20) card.appendChild(xpBar((tac.jobXp[j]||0)-x0,x1-x0,"x")); }
    const a=$("div","acts"); a.appendChild(coBtn("Mestiere e abilità",()=>{ coSel="hero"; coTab="mestieri"; coPick=null; coRedraw(); })); card.appendChild(a); root.appendChild(card); }
  root.appendChild($("h3",null,"Reclute ("+c.m.length+"/"+C.TAC_COMPANY_MAX+")"));
  root.appendChild($("p","muted","In battaglia scendono l'eroe e fino a 3 reclute schierate. Se sono meno di 3 unità, i Gregari del villaggio completano la squadra."));
  if(!c.m.length) root.appendChild($("div","card muted","Nessuna recluta. In Locanda trovi nuovi candidati ogni 15 minuti."));
  c.m.forEach(m=>{ const on=c.dep.indexOf(m.id)>=0, card=$("div","card"); card.appendChild(coHead(m,jn(jobOfChar(m))+" liv. "+jobLvOf(m)+" · Liv. "+m.level+" · "+(C.TAC_JOBS[jobOfChar(m)].role)));
    const hp=m.hp>0?Math.round(m.hp*100):100; card.appendChild($("div","muted","PF "+hp+"%"+(on?" · schierata":" · a riposo")));
    const x0=C.tacMemberXpForLevel(m.level), x1=C.tacMemberXpForLevel(m.level+1); card.appendChild(xpBar(hp,100)); card.appendChild($("div","muted","PE "+Math.max(0,(m.xp||0)-x0)+"/"+(x1-x0))); card.appendChild(xpBar((m.xp||0)-x0,x1-x0,"x"));
    const a=$("div","acts");
    a.appendChild(coBtn(on?"Schierata (tocca per riposo)":"Schiera in battaglia",()=>{ if(on) c.dep=c.dep.filter(x=>x!==m.id); else if(c.dep.length<5) c.dep.push(m.id); else { gtoast("Puoi schierare al massimo 5 reclute."); return; } try{persist();}catch(e){} coRedraw(); },on?"g on":""));
    a.appendChild(coBtn("Mestiere e abilità",()=>{ coSel=m.id; coTab="mestieri"; coPick=null; coRedraw(); }));
    a.appendChild(coBtn("Congeda",()=>{ if(!window.confirm("Congedare "+m.name+"? Non potrai riaverla se non assumendola di nuovo.")) return; c.m=c.m.filter(x=>x!==m); c.dep=c.dep.filter(x=>x!==m.id); try{persist();}catch(e){} coRedraw(); }));
    card.appendChild(a); root.appendChild(card); });
}
function coMestieri(root){
  const h=rpgHero(), c=comp(), all=[["hero",h]].concat(c.m.map(m=>[m.id,m]));
  if(!all.some(x=>x[0]===coSel)) coSel="hero"; const ch=charOf(coSel), tac=ch.tac;
  const pick=$("div","sl"); all.forEach(([id,x])=>{ const b=coBtn(x.name,()=>{ coSel=id; coPick=null; coRedraw(); },id===coSel?"on":""); b.style.minWidth="30%"; pick.appendChild(b); }); root.appendChild(pick);
  const job=jobOfChar(ch); root.appendChild($("h3",null,"Mestiere di "+ch.name));
  const g=$("div","jobs"); Object.keys(C.TAC_JOBS).forEach(j=>{ const J=C.TAC_JOBS[j]; if(!J.from) return; const card=$("div","card"); card.style.margin="0";
    const lk=!C.tacJobUnlocked(tac,j); card.innerHTML='<div class="n" style="font:700 14px Cinzel,serif">'+esc(J.name)+(J.adv?' <small>(avanzato)</small>':'')+'</div><div class="muted">'+esc(J.role)+'<br>Liv. mestiere '+((tac.jobLv&&tac.jobLv[j])||0)+' · MOV '+J.mov+' SAL '+J.jmp+(J.adv?'<br>'+(lk?'Richiede liv. 3 in: ':'Sbloccato (')+J.adv.map(b=>C.TAC_JOBS[b].name).join(' e ')+(lk?'':')'):'')+'</div>';
    if(lk) card.style.opacity=".55";
    const a=$("div","acts"); a.appendChild(coBtn(lk?"Bloccato":(j===job?"In uso":"Scegli"),()=>{ C.tacSetJob(tac,j); try{persist();}catch(e){} coPick=null; coRedraw(); },j===job?"g on":"",j===job||lk)); card.appendChild(a); g.appendChild(card); }); root.appendChild(g);
  tac.lvl=ch.level; const sl=C.tacCleanSlots(tac,ch.level); root.appendChild($("h3",null,"Abilità equipaggiate"));
  [["act","Azioni"],["rea","Reazioni"],["pas","Passive"]].forEach(([k,label])=>{ if(k==="act"){ root.appendChild($("div","muted","Azioni: tutte le "+sl.act.length+" abilità apprese sono usabili in battaglia")); const d=$("details","acc"); d.appendChild($("summary",null,"Elenco azioni apprese")); sl.act.forEach(id=>{ const a=C.tacAbility(id); if(a) d.appendChild($("div","muted","<b>"+esc(a.name)+"</b> · "+esc(C.TAC_JOBS[a.job]?C.TAC_JOBS[a.job].name:"")+(a.subName?" · "+esc(a.subName):"")+" · "+esc(costLabel(a)))); }); root.appendChild(d); return; }
    const n=C.tacSlotMax(k,ch.level), nx=C.tacSlotNextLv(k,ch.level); root.appendChild($("div","muted",label+" ("+n+(nx?" · altro slot al livello "+nx:"")+")")); const row=$("div","sl");
    for(let i=0;i<n;i++){ const id=sl[k][i], b=coBtn("",()=>{ coPick=(coPick&&coPick.k===k&&coPick.i===i)?null:{k,i}; coRedraw(); },(coPick&&coPick.k===k&&coPick.i===i)?"on":""); const a=id&&C.tacAbility(id); b.innerHTML=id?(esc(a?a.name:id)+"<small>"+esc(k==="act"?costLabel(a):(a&&a.desc)||"")+"</small>"):"<small>vuoto</small>"; row.appendChild(b); }
    root.appendChild(row); });
  if(coPick){ const k=coPick.k; const opts=tac.mastered.filter(id=>C.tacAbilityKind(id)===k); root.appendChild($("h3",null,"Scegli per lo slot"));
    const box=$("div","tac-sks"); box.style.maxHeight="none";
    opts.forEach(id=>{ const a=C.tacAbility(id), b=$("button","tac-sk"); b.type="button"; const eq=sl[k].indexOf(id)>=0;
      b.innerHTML="<b>"+esc(a.name)+"</b><span class='c'>"+esc(k==="act"?costLabel(a):(eq?"equipaggiata":""))+"</span><span class='d'>"+esc(k==="act"?[rangeText(a),areaText(a)].filter(Boolean).join(" · ")+" · "+(a.desc||""):(a.desc||""))+"</span>";
      b.onclick=()=>{ C.tacSetSlot(tac,k,coPick.i,id,ch.level); coPick=null; try{persist();}catch(e){} coRedraw(); }; box.appendChild(b); });
    if(sl[k][coPick.i]){ const b=$("button","tac-sk"); b.type="button"; b.innerHTML="<b>Svuota lo slot</b>"; b.onclick=()=>{ C.tacSetSlot(tac,k,coPick.i,null,ch.level); coPick=null; try{persist();}catch(e){} coRedraw(); }; box.appendChild(b); }
    if(!opts.length) box.appendChild($("div","muted","Nessuna abilità di questo tipo ancora padroneggiata."));
    root.appendChild(box); }
  /* abilita' del mestiere corrente */
  root.appendChild($("h3",null,"Abilità di "+C.TAC_JOBS[job].name));
  const lst=$("ul"); lst.style.cssText="margin:0;padding:0;list-style:none";
  const U=C.TAC_JOBLV_UNLOCK; C.tacJobSkills(job).forEach((sk,i)=>{ const ok=tac.mastered.indexOf(sk.id)>=0, li=$("li"); li.style.cssText="padding:6px 0;border-bottom:1px solid #2e1a12;font-size:13px"; li.innerHTML="<b style='color:"+(ok?"#9be8a8":"#b8a888")+"'>"+esc(sk.name)+"</b> · "+(ok?"padroneggiata":"mestiere liv. "+U[i])+"<br><span class='muted'>"+esc(costLabel(sk))+" · "+esc([rangeText(sk),areaText(sk)].filter(Boolean).join(" · "))+" · "+esc(sk.desc||"")+"</span>"; lst.appendChild(li); });
  const rea=C.TAC_REACTIONS.find(x=>x.job===job), pas=C.TAC_PASSIVES.find(x=>x.job===job);
  [[rea,C.TAC_JOBLV_REA,"Reazione"],[pas,C.TAC_JOBLV_PAS,"Passiva"]].forEach(([a,lv,t])=>{ if(!a) return; const ok=tac.mastered.indexOf(a.id)>=0, li=$("li"); li.style.cssText="padding:6px 0;border-bottom:1px solid #2e1a12;font-size:13px"; li.innerHTML="<b style='color:"+(ok?"#9be8a8":"#b8a888")+"'>"+t+": "+esc(a.name)+"</b> · "+(ok?"padroneggiata":"mestiere liv. "+lv)+"<br><span class='muted'>"+esc(a.desc||"")+"</span>"; lst.appendChild(li); });
  root.appendChild(lst);
  /* 1.3.0: specializzazioni di sottoclasse */
  const subs=C.tacJobSubSkills(job), subP=C.tacJobSubPassives(job);
  if(subs.length){ const jl=(tac.jobLv&&tac.jobLv[job])||0; root.appendChild($("h3",null,"Specializzazioni di "+C.TAC_JOBS[job].name+" ("+new Set(subs.map(s=>s.sub)).size+")"));
    root.appendChild($("div","muted",jl>=3?"Si imparano con i PA, una alla volta, dopo le abilità del mestiere.":"Si sbloccano al livello 3 del mestiere (ora "+jl+")."));
    const by={}; subs.forEach(s=>{ (by[s.sub]=by[s.sub]||{n:s.subName,a:[]}).a.push(s); }); subP.forEach(p=>{ (by[p.sub]=by[p.sub]||{n:p.subName,a:[]}).a.push(p); });
    Object.keys(by).forEach(k=>{ const g=by[k], got=g.a.filter(x=>tac.mastered.indexOf(x.id)>=0).length, d=$("details","acc");
      d.appendChild($("summary",null,esc(g.n)+" · "+got+"/"+g.a.length));
      g.a.forEach(a=>{ const ok=tac.mastered.indexOf(a.id)>=0, kind=C.tacAbilityKind(a.id), pa=(tac.ap&&tac.ap[a.id])||0; d.appendChild($("div","muted","<b style='color:"+(ok?"#9be8a8":"#b8a888")+"'>"+esc(a.name)+"</b> · "+(kind==="act"?esc(costLabel(a))+" · "+esc([rangeText(a),areaText(a)].filter(Boolean).join(" · ")):"Passiva")+" · "+(ok?"appresa":pa+"/"+C.tacApNeed(a)+" PA")+"<br>"+esc(a.desc||""))); });
      root.appendChild(d); }); }
}
function costLabel(a){ if(!a) return ""; const c=a.cost||{}, t=[]; if(c.pt) t.push("PT "+c.pt); if(c.pm) t.push("PM "+c.pm); return t.length?t.join(" · "):"gratis"; }
function coReclute(root){
  const h=rpgHero(), c=comp(), p=recruitPool(), ms=(typeof RPG_SHOP_RESTOCK_MS!=="undefined")?RPG_SHOP_RESTOCK_MS:15*60*1000;
  root.appendChild($("h3",null,"Locanda: candidati"));
  const left=Math.max(0,ms-(Date.now()-p.ts)); root.appendChild($("p","muted","Oro: "+h.gold+" · Compagnia "+c.m.length+"/"+C.TAC_COMPANY_MAX+" · nuovi candidati tra "+Math.ceil(left/60000)+" min."));
  const cost=recruitCost(c.m.length,h.level);
  if(!p.list.length) root.appendChild($("div","card muted","Per ora nessun candidato: torna fra poco."));
  p.list.forEach(r=>{ const card=$("div","card"); card.appendChild(coHead(r,C.TAC_JOBS[jobOfChar(r)].name+" · Liv. "+r.level+" · "+(C.TAC_JOBS[jobOfChar(r)].role)));
    card.appendChild($("div","muted","FOR "+r.str+" DES "+r.dex+" COS "+r.con+" INT "+r.int+" SAG "+r.wis+" CAR "+r.cha));
    const a=$("div","acts"); const full=c.m.length>=C.TAC_COMPANY_MAX, poor=h.gold<cost;
    a.appendChild(coBtn(full?"Compagnia al completo":("Assumi · "+cost+" oro"),()=>{ hire(r,cost); },"",full||poor)); card.appendChild(a);
    if(!full&&poor) card.appendChild($("div","muted","Servono altre "+(cost-h.gold)+" monete.")); root.appendChild(card); });
  const a=$("div","acts"); a.appendChild(coBtn("Fai riposare la Compagnia",()=>{ healCompany(); try{persist();}catch(e){} gtoast("La Compagnia è riposata."); coRedraw(); })); root.appendChild(a);
}
function hire(r,cost){
  const h=rpgHero(), c=comp(), p=h.recruits; if(c.m.length>=C.TAC_COMPANY_MAX||h.gold<cost) return;
  const i=p.list.indexOf(r); if(i<0) return; p.list.splice(i,1); h.gold-=cost; r.hired=Date.now(); r.hp=0; c.m.push(r); if(c.dep.length<5) c.dep.push(r.id);
  try{ rpgLog(r.name+" si unisce alla Compagnia."); persist(); }catch(e){} gtoast(r.name+" si unisce alla Compagnia."); coRedraw();
}
/* ---------- Tappa 3: Padronanza, Equipaggio, Emporio ---------- */
const SLOT_LABEL={weapon:"Arma",armor:"Armatura",helm:"Elmo",gloves:"Guanti",boots:"Stivali",accessory:"Accessorio"};
const KIND_LABEL={act:"Azione",rea:"Reazione",pas:"Passiva"};
function inv(){ return STATE.rpg.inventory||[]; }
function itemRarity(it){ const t=it.dt!=null?it.dt:it.tier|0; return ["common","common","uncommon","uncommon","rare","epic","legendary"][Math.max(0,Math.min(6,t))]; }
function itemColor(it){ try{ return (RPG_RARITY[it.rarity||itemRarity(it)]||RPG_RARITY.common).color; }catch(e){ return "#e9dcc2"; } }
function sweepEq(){                                 // un oggetto indossato dall'eroe non può stare anche addosso a una recluta, né oggetti spariti
  try{ const h=rpgHero(), c=comp(), ids=new Set(inv().map(i=>i.id)), taken=new Set(); Object.keys(h.equipment||{}).forEach(s=>{ if(h.equipment[s]) taken.add(h.equipment[s]); });
    c.m.forEach(m=>{ if(!m.eq) m.eq={}; Object.keys(m.eq).forEach(s=>{ const id=m.eq[s]; if(!id||!ids.has(id)||taken.has(id)){ m.eq[s]=null; } else taken.add(id); }); }); }catch(e){}
}
function ownerOf(id){ const h=rpgHero(); if(h.equipment&&Object.keys(h.equipment).some(s=>h.equipment[s]===id)) return "hero"; const m=comp().m.find(m=>m.eq&&Object.keys(m.eq).some(s=>m.eq[s]===id)); return m?m.id:null; }
function itemsOf(ch){ return C.tacEquippedItems(ch,inv()); }
function itemTeachLine(it){ try{ const t=C.tacTeachesOf(it); if(!t.length) return ""; return "📖 Insegna: "+t.map(x=>abName(x.id)).join(", ")+" ("+t[0].ap+" PA)"; }catch(e){ return ""; } }
function abilityBlurb(id){ const a=C.tacAbility(id); if(!a) return ""; const k=C.tacAbilityKind(id); return k==="act"?([costLabel(a),rangeText(a),areaText(a)].filter(Boolean).join(" · ")+" · "+(a.desc||"")):(a.desc||""); }
function teachPreview(ch,it){                       // righe HTML: cosa insegna l'oggetto a questo personaggio e a che punto è
  const tac=ch.tac, out=[]; C.tacTeachesOf(it).forEach(t=>{ const a=C.tacAbility(t.id); if(!a) return; const k=C.tacAbilityKind(t.id), ok=tac.mastered.indexOf(t.id)>=0, cur=Math.min(t.ap,(tac.ap&&tac.ap[t.id])||0);
    const bd=ok?"<span class='bd ok'>✓ PADRONEGGIATA</span>":(cur>0?"<span class='bd run'>IN CORSO</span>":"<span class='bd new'>📖 NUOVA</span>");
    out.push("<div class='tp"+(ok?" ok":"")+"'><div class='tr'><b>"+esc(a.name)+"</b> <span class='tg'>"+KIND_LABEL[k]+"</span>"+bd+"</div>"+(ok?"":"<div class='tb'><i style='width:"+Math.max(3,Math.round(100*cur/t.ap))+"%'></i></div><span class='c'>"+cur+"/"+t.ap+" PA</span>")+"<details><summary>Dettagli</summary><span class='d'>"+esc(abilityBlurb(t.id))+"</span></details></div>"); });
  return out.join("");
}
function battlesLeft(need,cur,rate){ const pa=Math.max(1,C.tacBattlePa({enemies:4,kills:1,acted:true})*rate); return Math.max(1,Math.ceil((need-cur)/pa)); }
function charPick(root){ const c=comp(), all=[["hero",rrpg()]].concat(c.m.map(m=>[m.id,m])); if(!all.some(x=>x[0]===coSel)) coSel="hero";
  const wrap=$("div","pickw"); wrap.appendChild($("div","pickn",(all.findIndex(x=>x[0]===coSel)+1)+"/"+all.length+" · "+esc(charOf(coSel).name)));
  const pick=$("div","chips"); pick.setAttribute("role","tablist"); all.forEach(([id,x])=>{ const b=coBtn("",()=>{ coSel=id; coPick=null; coRedraw(); },id===coSel?"on":""); b.setAttribute("aria-pressed",id===coSel?"true":"false");
    const cv=portraitFor(x); cv.style.cssText="width:32px;height:32px;flex:0 0 32px"; b.appendChild(cv); const sp=$("span",null,esc(x.name.split(" ")[0])+"<small>Liv. "+x.level+"</small>"); b.appendChild(sp); pick.appendChild(b); });
  wrap.appendChild(pick); root.appendChild(wrap); const on=pick.querySelector(".on"); if(on) setTimeout(()=>{ try{ pick.scrollLeft=Math.max(0,on.offsetLeft-12); }catch(e){} },0); return charOf(coSel); }
function rrpg(){ return rpgHero(); }
function coPadronanza(root){
  sweepEq(); const ch=charPick(root), tac=ch.tac, job=jobOfChar(ch); tac.lvl=ch.level; if(!tac.ap) tac.ap={};
  const stone=inv().find(i=>i.stone), stoneN=stone?(stone.qty||1):0, items=itemsOf(ch), L=C.tacLearning(tac,items,job);
  const typ=C.tacBattlePa({enemies:4,kills:1,acted:true});
  root.appendChild($("h3",null,"Padronanza di "+ch.name));
  { const card=$("div","card sum"); const n=C.tacMasteredJobs(tac);
    card.innerHTML="<div class='sg'><div><b>"+typ+"</b><span>PA a battaglia</span></div><div><b>"+L.length+"</b><span>in apprendimento</span></div><div><b>"+stoneN+"</b><span>Pietre di Studio</span></div><div><b>"+n+"/"+Object.keys(C.TAC_JOBS).length+"</b><span>mestieri maestri</span></div></div>"+
      "<div class='muted'>"+esc(C.TAC_JOBS[job].name)+" liv. "+jobLvOf(ch)+" · Liv. "+ch.level+(n?" · maestria +"+Math.min(3,n)*3+"% PF e attacco":"")+"</div>"; root.appendChild(card); }
  root.appendChild($("h3",null,"In apprendimento ("+L.length+")"));
  if(!L.length) root.appendChild($("div","card muted","Niente in apprendimento. Equipaggia oggetti che insegnano abilità dalla scheda Equipaggio o compra qualcosa all'Emporio."));
  L.sort((a,b)=>(b.rate-a.rate)||((b.need-(tac.ap[b.id]||0))-(a.need-(tac.ap[a.id]||0))));
  L.forEach(l=>{ const a=C.tacAbility(l.id), k=C.tacAbilityKind(l.id), cur=Math.min(l.need,tac.ap[l.id]||0), card=$("div","card");
    card.innerHTML="<div class='tr'><b style='font:700 16px Cinzel,serif'>"+esc(a.name)+"</b> <span class='tg'>"+KIND_LABEL[k]+"</span><span class='pa'>"+cur+"/"+l.need+" PA</span></div>";
    card.appendChild(xpBar(cur,l.need)); card.appendChild($("div","muted","📖 "+(l.src==="oggetto"?"da "+esc(l.from):"dal mestiere, a metà velocità")+" · circa "+battlesLeft(l.need,cur,l.rate)+" battaglie"));
    card.appendChild($("details",null,"<summary>Dettagli</summary><span class='d'>"+esc(abilityBlurb(l.id))+"</span>"));
    if(stoneN){ const ac=$("div","acts"); ac.appendChild(coBtn("Usa Pietra di Studio (+"+C.TAC_STONE_AP+" PA)",()=>{ const r=C.tacApplyStone(tac,l.id,items,ch.level); if(!r) return; stone.qty=(stone.qty||1)-1; if(stone.qty<=0) STATE.rpg.inventory=inv().filter(i=>i!==stone);
      try{persist();}catch(e){} gtoast(r.learned?(a.name+" padroneggiata!"):(a.name+": "+r.ap+"/"+r.need+" PA")); coRedraw(); })); card.appendChild(ac); } root.appendChild(card); });
  const dj=$("details","acc"); dj.appendChild($("summary",null,"Mestieri e maestria"));
  Object.keys(C.TAC_JOBS).forEach(j=>{ const J=C.TAC_JOBS[j]; if(!J.from) return; const ids=C.tacJobSkills(j).map(s=>s.id).concat(C.TAC_REACTIONS.filter(r=>r.job===j).map(r=>r.id),C.TAC_PASSIVES.filter(p=>p.job===j).map(p=>p.id));
    const got=ids.filter(id=>tac.mastered.indexOf(id)>=0).length, lv=(tac.jobLv&&tac.jobLv[j])||0, x0=C.tacJobXpToReach(Math.max(1,lv)), x1=C.tacJobXpToReach(lv+1), row=$("div","jr");
    row.innerHTML="<div style='display:flex;justify-content:space-between;gap:8px'><b>"+esc(J.name)+(j===job?" · in uso":"")+"</b><span class='muted'>"+got+"/"+ids.length+(got===ids.length?" · Maestro":"")+"</span></div><div class='muted'>"+(lv?("Livello mestiere "+lv+(lv>=20?" (massimo)":" · "+Math.max(0,(tac.jobXp[j]||0)-x0)+"/"+(x1-x0))):"Mai esercitato")+"</div>";
    row.appendChild(xpBar(got,ids.length)); dj.appendChild(row); }); root.appendChild(dj);
  const ds=$("details","acc"); ds.appendChild($("summary",null,"Slot di abilità")); [["act","Azioni"],["rea","Reazioni"],["pas","Passive"]].forEach(([k,n])=>{ const mx=C.tacSlotMax(k,ch.level), nx=C.tacSlotNextLv(k,ch.level); if(k==="act"){ ds.appendChild($("div","muted","<b>"+n+"</b>: tutte le apprese")); return; } ds.appendChild($("div","muted","<b>"+n+"</b>: "+mx+" slot"+(nx?" · il prossimo al livello "+nx:" · al massimo"))); }); root.appendChild(ds);
}
function coEquip(root){
  sweepEq(); const ch=charPick(root), isHero=coSel==="hero", map=isHero?(ch.equipment||(ch.equipment={})):(ch.eq=ch.eq||{});
  root.appendChild($("h3",null,"Equipaggio di "+ch.name));
  root.appendChild($("p","muted","Combatti con l'oggetto indosso per imparare le sue abilità: una volta padroneggiate restano tue."));
  const slots=["weapon","armor","helm","gloves","boots","accessory"];
  slots.forEach(s=>{ const it=map[s]&&inv().find(i=>i.id===map[s]), card=$("div","card"), open=coPick&&coPick.eq===s;
    const head=$("div","eqh"); head.innerHTML="<span class='sn'>"+SLOT_LABEL[s]+"</span><b style='color:"+(it?itemColor(it):"#8a7a60")+"'>"+(it?esc(it.name):"vuoto")+"</b>"; card.appendChild(head);
    if(it){ const st=(typeof rpgItemStatLine==="function")?rpgItemStatLine(it).replace(/\s*·?\s*📖[^·]*$/,"").replace(/\s*·\s*$/,""):""; if(st) card.appendChild($("div","muted",esc(st))); const tp=teachPreview(ch,it); if(tp) card.appendChild($("div","tps",tp)); else card.appendChild($("div","muted","Non insegna nulla.")); }
    const a=$("div","acts"); a.appendChild(coBtn(open?"Chiudi elenco":(it?"Cambia":"Scegli oggetto"),()=>{ coPick=open?null:{eq:s}; coRedraw(); },open?"on":""));
    if(it) a.appendChild(coBtn("Togli",()=>{ map[s]=null; try{persist();}catch(e){} coPick=null; coRedraw(); })); card.appendChild(a);
    if(open){ const cands=inv().filter(i=>i.slot===s&&i!==it&&!i.stone).sort((a,b)=>((b.didactic?1:0)-(a.didactic?1:0))||((b.tier|0)-(a.tier|0)));
      const box=$("div","tac-sks"); box.style.maxHeight="none"; box.style.marginTop="8px";
      if(!cands.length) box.appendChild($("div","muted","Nessun oggetto adatto nello zaino. Ne trovi in battaglia e all'Emporio."));
      cands.forEach(c=>{ const o=ownerOf(c.id), b=$("button","tac-sk"); b.type="button"; const stl=(typeof rpgItemStatLine==="function")?rpgItemStatLine(c).replace(/\s*·?\s*📖[^·]*$/,"").replace(/\s*·\s*$/,""):"";
        b.innerHTML="<b style='color:"+itemColor(c)+"'>"+esc(c.name)+"</b><span class='c'>"+(o&&o!==coSel?"in uso a "+esc(o==="hero"?rpgHero().name:(charOf(o)||{name:"?"}).name):"")+"</span>"+(stl?"<span class='d'>"+esc(stl)+"</span>":"")+"<span class='w2'>"+(teachPreview(ch,c)||"<span class='d'>Non insegna nulla.</span>")+"</span>";
        b.onclick=()=>{ const prev=ownerOf(c.id); if(prev==="hero"){ const h=rpgHero(); Object.keys(h.equipment).forEach(k=>{ if(h.equipment[k]===c.id) h.equipment[k]=null; }); } else if(prev){ const pm=charOf(prev); Object.keys(pm.eq).forEach(k=>{ if(pm.eq[k]===c.id) pm.eq[k]=null; }); }
          map[s]=c.id; coPick=null; try{persist();}catch(e){} coRedraw(); }; box.appendChild(b); }); card.appendChild(box); }
    root.appendChild(card); });
}
function stockSeed(){ const ms=(typeof RPG_SHOP_RESTOCK_MS!=="undefined")?RPG_SHOP_RESTOCK_MS:900000; return Math.floor(Date.now()/ms)*2654435761+C.tacHashStr(rpgHero().name||"x"); }
function makeItem(tpl){
  const o=C.tacItemTemplate(tpl); o.id="d"+(++RPG_LOOT_SEQ)+uid(); o.dt=tpl.t; o.rarity=itemRarity({dt:tpl.t});
  if(o.slot==="weapon"){ o.tier=Math.max(0,tpl.t-1); const w=RPG_SHOP_WEAPONS[Math.min(o.tier,RPG_SHOP_WEAPONS.length-1)]; o.dmg=w.die; o.icon="sword"; } else o.icon=o.slot==="armor"?"shield":(o.slot==="accessory"?"charm":o.slot);
  return o;
}
function giveStone(n){ let s=inv().find(i=>i.stone); if(!s){ s={id:"st"+(++RPG_LOOT_SEQ)+uid(),kind:"relic",slot:"relic",name:"Pietra di Studio",stone:true,rarity:"rare",value:60,qty:0,plus:0,tier:0,ac:0,atk:0,icon:"relic",stackable:true,lore:"Una pietra incisa di formule: dona "+C.TAC_STONE_AP+" PA a un'abilità in apprendimento."}; STATE.rpg.inventory.push(s); } s.qty=(s.qty||0)+n; }
function coEmporio(root){
  const h=rpgHero(), ms=(typeof RPG_SHOP_RESTOCK_MS!=="undefined")?RPG_SHOP_RESTOCK_MS:900000, left=Math.max(0,ms-(Date.now()%ms));
  root.appendChild($("h3",null,"Emporio del Sapere"));
  root.appendChild($("p","muted","Oro: "+h.gold+" · l'assortimento cambia fra "+Math.ceil(left/60000)+" min. Gli oggetti più rari compaiono con il livello."));
  { const card=$("div","card"); card.innerHTML="<b style='font:700 14px Cinzel,serif'>Pietra di Studio</b><div class='muted'>+"+C.TAC_STONE_AP+" PA a un'abilità in apprendimento. In zaino: "+((inv().find(i=>i.stone)||{}).qty||0)+"</div>";
    const a=$("div","acts"); a.appendChild(coBtn("Compra · 150 oro",()=>{ if(h.gold<150) return; h.gold-=150; giveStone(1); try{persist();}catch(e){} gtoast("Pietra di Studio acquistata."); coRedraw(); },"",h.gold<150)); card.appendChild(a); root.appendChild(card); }
  const ch=charOf(coSel)||h;
  C.tacShopStock(stockSeed(),h.level,8).forEach(tpl=>{ const price=C.tacItemPrice(tpl.t), card=$("div","card"), it=makeItem(tpl);
    card.innerHTML="<b style='color:"+itemColor(it)+";font-size:16px;line-height:1.25'>"+esc(tpl.n)+"</b><div class='muted'>"+esc(SLOT_LABEL[tpl.s])+" · "+C.TAC_RARITY_NAME[tpl.t]+"</div>";
    const st=(typeof rpgItemStatLine==="function")?rpgItemStatLine(it).replace(/\s*·?\s*📖[^·]*$/,"").replace(/\s*·\s*$/,""):""; if(st) card.appendChild($("div","muted",esc(st))); card.appendChild($("div","tps",teachPreview(h,it)));
    const a=$("div","acts"); a.appendChild(coBtn("Compra · "+price+" oro",()=>{ if(h.gold<price) return; h.gold-=price; STATE.rpg.inventory.push(makeItem(tpl)); try{persist();}catch(e){} gtoast(tpl.n+" nello zaino."); coRedraw(); },"",h.gold<price)); card.appendChild(a); root.appendChild(card); });
}


/* ---------- 1.172.0: Spedizioni (missioni a tempo per le reclute, come le commissioni di Final Fantasy Tactics) ---------- */
const EXP_DEFS=[
  {id:"pattuglia",n:"Pattuglia dei sentieri",d:1,min:10,txt:"Una ronda attorno al villaggio contro banditi e lupi."},
  {id:"scorta",n:"Scorta della carovana",d:2,min:30,txt:"Accompagna un mercante fino al passo di montagna."},
  {id:"ricognizione",n:"Ricognizione della cripta",d:2,min:45,txt:"Mappa i corridoi esterni e conta i non morti."},
  {id:"caccia",n:"Caccia alla bestia",d:3,min:60,txt:"Una belva razzia le fattorie: va fermata prima del raccolto."},
  {id:"reliquia",n:"Recupero della reliquia",d:4,min:90,txt:"Un santuario crollato custodisce un oggetto sacro."},
  {id:"covo",n:"Assedio del covo",d:5,min:120,txt:"Il covo dei razziatori è al limite: serve una squadra scelta."}
];
function expState(){ const t=tms(); if(!t.exp||typeof t.exp!=="object") t.exp={act:[],n:0,ok:0}; if(!Array.isArray(t.exp.act)) t.exp.act=[]; return t.exp; }
function expLevel(def){ return Math.max(1,Math.round(rpgHero().level*0.85+def.d*2-1)); }
function expChance(def,members){ if(!members.length) return 0; const L=expLevel(def), avg=members.reduce((a,m)=>a+(m.level||1)+Math.floor(jobLvOf(m)/4),0)/members.length; return Math.max(0.15,Math.min(0.95,0.5+(avg-L)*0.04+0.08*(members.length-1))); }
function expFmt(ms){ const m=Math.max(0,Math.ceil(ms/60000)); return m>=60?Math.floor(m/60)+" h "+(m%60?(m%60)+" min":""):m+" min"; }
function expCollect(a){ const E=expState(), def=EXP_DEFS.find(d=>d.id===a.def), c=comp(), h=rpgHero(), mem=a.m.map(id=>c.m.find(x=>x.id===id)).filter(Boolean);
  const roll=((C.tacHashStr(a.def+"|"+a.start+"|"+a.m.join(","))%1000)/1000), win=roll<a.ch, L=expLevel(def);
  const gold=Math.round((24+L*10)*def.d*(win?1:0.25)); h.gold+=gold;
  mem.forEach(m=>{ delete m.away; if(!win) m.hp=0.4; if(m.tac){ const j=jobOfChar(m); m.tac.jobXp[j]=(m.tac.jobXp[j]||0)+(win?18:6)*def.d; } });
  let extra=""; if(win&&def.d>=3){ try{ giveStone(1); extra=" e una Pietra di Studio"; }catch(e){} }
  E.act=E.act.filter(x=>x!==a); E.n++; if(win) E.ok++; try{persist();}catch(e){}
  gtoast((win?"Spedizione riuscita: ":"Spedizione fallita: ")+def.n+" · +"+gold+" oro"+extra+".");
}
function coSpedizioni(root){
  const E=expState(), c=comp(), now=Date.now();
  E.act.filter(a=>a.end<=now).forEach(expCollect);
  root.appendChild($("h3",null,"Spedizioni"));
  root.appendChild($("p","muted","Manda da 1 a 3 reclute in missione a tempo: tornano con oro, punti abilità e, nelle imprese difficili, una Pietra di Studio. Mentre sono via non scendono in battaglia. Riuscite "+E.ok+" su "+E.n+"."));
  if(E.act.length){ root.appendChild($("h3",null,"In corso")); E.act.forEach(a=>{ const def=EXP_DEFS.find(d=>d.id===a.def), card=$("div","card"), names=a.m.map(id=>{ const m=c.m.find(x=>x.id===id); return m?m.name:"?"; }).join(", ");
    card.innerHTML="<b style='font:700 14px Cinzel,serif'>"+esc(def.n)+"</b><div class='muted'>"+esc(names)+" · rientro fra "+expFmt(a.end-now)+" · successo stimato "+Math.round(a.ch*100)+"%</div>"; card.appendChild(xpBar(now-a.start,a.end-a.start,"x"));
    const ac=$("div","acts"); ac.appendChild(coBtn("Richiama (fallisce)",()=>{ a.end=Date.now(); a.ch=0; coRedraw(); })); card.appendChild(ac); root.appendChild(card); });
    if(E.act.some(a=>a.end>now)) setTimeout(()=>{ if(coRoot===root&&coTab==="spedizioni") coRedraw(); },30000); }
  const free=c.m.filter(m=>!(m.away>now));
  root.appendChild($("h3",null,"Disponibili"));
  if(!c.m.length){ root.appendChild($("div","card muted","Servono reclute: assumile in Locanda.")); return; }
  if(window.__expSel==null||!Array.isArray(window.__expSel)) window.__expSel=[]; window.__expSel=window.__expSel.filter(id=>free.some(m=>m.id===id));
  const pick=$("div","sl"); free.forEach(m=>{ const on=window.__expSel.indexOf(m.id)>=0, b=coBtn(m.name+" · "+(jobLvOf(m)),()=>{ const i=window.__expSel.indexOf(m.id); if(i>=0) window.__expSel.splice(i,1); else if(window.__expSel.length<3) window.__expSel.push(m.id); coRedraw(); },on?"on":""); b.style.minWidth="30%"; pick.appendChild(b); }); root.appendChild(pick);
  const sel=window.__expSel.map(id=>c.m.find(m=>m.id===id)).filter(Boolean);
  EXP_DEFS.forEach(def=>{ const ch=expChance(def,sel), L=expLevel(def), card=$("div","card");
    card.innerHTML="<b style='font:700 14px Cinzel,serif'>"+esc(def.n)+"</b> <small>(liv. "+L+" · difficoltà "+def.d+")</small><div class='muted'>"+esc(def.txt)+"<br>Durata "+expFmt(def.min*60000)+" · ricompensa circa "+((24+L*10)*def.d)+" oro"+(def.d>=3?" + Pietra di Studio":"")+(sel.length?" · successo "+Math.round(ch*100)+"%":"")+"</div>";
    const ac=$("div","acts"); ac.appendChild(coBtn(sel.length?"Invia ("+sel.length+")":"Scegli le reclute",()=>{ const t=Date.now(); sel.forEach(m=>{ m.away=t+def.min*60000; c.dep=c.dep.filter(x=>x!==m.id); }); E.act.push({def:def.id,start:t,end:t+def.min*60000,m:sel.map(m=>m.id),ch:ch}); window.__expSel=[]; try{persist();}catch(e){} coRedraw(); },"",!sel.length)); card.appendChild(ac); root.appendChild(card); });
}
function coBuild(root){ coTabs(root); sweepEq(); if(coTab==="mestieri") coMestieri(root); else if(coTab==="padronanza") coPadronanza(root); else if(coTab==="equip") coEquip(root); else if(coTab==="spedizioni") coSpedizioni(root); else if(coTab==="mondo") coMondo(root); else if(coTab==="emporio") coEmporio(root); else if(coTab==="reclute") coReclute(root); else coCompagnia(root); }
function companyView(tab){ ensureCss(); migrate(); if(tab) coTab=tab; coPick=null; const root=$("div","tac-co"); coRoot=root; coBuild(root); return root; }
function setCompanyTab(t){ coTab=t; }

/* ---------- fine battaglia ---------- */
function frac(){ const h=C.tacAlive(M.st).concat(M.st.units).find(u=>u.main); return h?Math.max(0,h.hp/h.maxHp):0; }
function payPotions(hero,st){ hero.potions=Math.max(0,(hero.potions||0)-(st.potUsed||0)); st.potUsed=0; }
function finish(){
  if(!M) return; const st=M.st, r=STATE.rpg, hero=r.hero; if(!hero||!r.tbattle){ teardown(); return; }
  const meta=M.meta, hu=st.units.find(u=>u.main), fr=hu?hu.hp/hu.maxHp:0;
  hero.atkBonus=0; hero.acBonus=0; payPotions(hero,st);
  if(st.over==="victory") (meta&&meta.mission?applyMissionVictory:applyVictory)(hero,meta,fr);
  else applyDefeat(hero,meta);
}
function grantPa(ch,u,again,boss,elite,nFoes,notes,mul,extra){
  if(again||!ch.tac) return; const acted=(u.acts||0)>0, jx=boss?50:elite?35:25, tac=ch.tac; tac.lvl=ch.level;
  const g=C.tacGainJobXp(tac,jx+(acted?5:0)); if(g.up) notes.push(ch.name+": mestiere al livello "+g.lv);
  const nm=ids=>ids.map(id=>{const a=C.tacAbility(id);return a?a.name:id;}).join(", ");
  if(g.added&&g.added.length) notes.push(ch.name+" padroneggia: "+nm(g.added));
  const pa=C.tacBattlePa({enemies:nFoes,kills:u.kills||0,boss,elite,acted,mul:mul})+(acted?(extra||0):0), r=C.tacGainAp(tac,pa,C.tacEquippedItems(ch,STATE.rpg.inventory||[]),ch.level);
  notes.push(ch.name+" guadagna "+pa+" PA"+(r.learned.length?" e padroneggia: "+nm(r.learned):""));
  return pa;
}
function applyVictory(hero,meta,fr){
  const r=STATE.rpg, dungeon=rpgDungeon(hero.dungeonId), foes=M.st.units.filter(u=>!u.ally);
  const tot={xp:0,gold:0,herbs:0,ore:0,loot:[]}; let boss=false,elite=false;
  r._tdone=r._tdone||[]; const again=!!(meta&&meta.id&&r._tdone.indexOf(meta.id)>=0);   // premi idempotenti: un solo pagamento per battaglia
  const mul=C.tacBattleMuls(M.st);
  foes.forEach(u=>{ if(u.summoned||u.fled||u.reinf) return; const en=u.ref||{xp:10,name:u.name}; const rw=rpgVictoryRewards(hero,en,dungeon); tot.xp+=rw.xp;tot.gold+=rw.gold;tot.herbs+=rw.herbs;tot.ore+=rw.ore;tot.loot.push(...rw.loot);
    if(en.boss) boss=true; if(en.elite) elite=true; hero.kills=(hero.kills||0)+1;
    const baseName=en.baseName||en.name; const c=r.codex[baseName]||{creature:baseName,family:(rpgMonsterData(baseName).family),kills:0,encounters:0,first_depth:hero.depth}; c.kills++;c.encounters++; r.codex[baseName]=c;
    rpgHeroQuests(hero).forEach(q=>{ if(q.target===baseName&&q.count<q.needed) q.count++; }); });
  tot.xp=Math.round(tot.xp*mul.xp); tot.gold=Math.round(tot.gold*mul.gold);
  if(again){ tot.xp=0;tot.gold=0;tot.herbs=0;tot.ore=0;tot.loot=[]; }
  else { try{ const dr=C.tacDropItem(Math.random,hero.depth||1,boss,elite); if(dr) tot.loot.push(makeItem(dr)); if(boss&&Math.random()<0.5){ giveStone(1); } }catch(e){} }
  hero.xp+=tot.xp; hero.gold+=tot.gold; hero.herbs+=tot.herbs; hero.ore+=tot.ore;
  if(boss){ hero.bossesSlain=(hero.bossesSlain||0)+1; if(hero.dungeonId==="godsdungeon") hero.godsDungeonCleared=true; }
  tot.loot.forEach(it=>r.inventory.push(it));
  const dm=rpgDerivedHero(hero,rpgInv()); hero.hp=Math.max(1,Math.round(fr*dm.maxHp));
  const notes=[], co=comp(); sweepEq(); const al=M.st.units.filter(u=>u.ally&&!u.summoned), dmul=C.tacDiffMul(foes.reduce((a,f)=>a+(f.level||1),0)/Math.max(1,foes.length), al.reduce((a,f)=>a+(f.level||1),0)/Math.max(1,al.length));
  const nF=foes.filter(f=>!f.summoned&&!f.fled).length;
  M.st.units.filter(u=>u.ally&&!u.summoned&&!u.vip).forEach(u=>{
    const acted=(u.acts||0)>0;
    if(u.main){ grantPa(hero,u,again,boss,elite,nF,notes,dmul); return; }
    const m=u.member&&co.m.find(x=>x.id===u.member); if(!m) return;
    m.hp=u.alive?Math.max(0.05,Math.min(1,u.hp/u.maxHp)):0.05;
    if(again) return;
    m.xp=(m.xp||0)+Math.round(tot.xp*(acted?0.9:0.5)); const up=C.tacMemberLevelUp(m); if(up>0) notes.push(m.name+" sale al livello "+m.level);
    grantPa(m,u,again,boss,elite,nF,notes,dmul);
  });
  if(meta&&meta.id){ r._tdone.push(meta.id); if(r._tdone.length>20) r._tdone.shift(); }
  r.battleLog.unshift({battle_key:uid(),enemy:foes[0].name+(foes.length>1?" +"+(foes.length-1):""),boss,elite,depth:hero.depth,outcome:"win",xp:tot.xp,gold:tot.gold,loot:tot.loot.map(l=>l.name),ts:Date.now(),tactical:true});
  if(r.battleLog.length>200) r.battleLog.length=200;
  if(r.dungeonMap) (meta.keys||[]).forEach(k=>{ delete r.dungeonMap.monsters[k]; });
  if(meta&&meta.comm&&!again){ const cq=C.TAC_COMM.commissions.find(x=>x.id===meta.comm), tq=tms(); if(cq&&!(tq.comm&&tq.comm[cq.id])){ tq.comm=tq.comm||{}; tq.comm[cq.id]=Date.now(); try{ const sf=C.tacSeatFaction(cq.region); if(sf) C.tacAddRep(tq,sf.id,1); }catch(e){} hero.gold+=cq.rewardGold; tot.gold+=cq.rewardGold; tq.rep+=cq.rewardRep; notes.push("Commissione compiuta: "+cq.title+" (+"+cq.rewardGold+" oro, +"+cq.rewardRep+" reputazione)."); notes.push(cq.done); } }
  if(meta&&meta.boss&&!again){ const te=tms(), ek=C.tacEco(te); if(!ek.boss[meta.boss]){ ek.boss[meta.boss]=Date.now(); const bid=String(meta.boss).split(":")[0], bb=C.TAC_ECO.bosses.find(x=>x.id===bid); if(bb){ const rw=C.tacBossReward(bb,hero.level); ek.trophy[bid]=(ek.trophy[bid]|0)+1; hero.gold+=rw.gold; tot.gold+=rw.gold; te.rep+=rw.rep; try{ C.tacAddRep(te,"custodi",1); }catch(e){} notes.push(bb.name+" è caduto (+"+rw.gold+" oro, +"+rw.rep+" reputazione). "+bb.win); } } }
  r._combatCellKey=null; r.combat=null; r.tbattle=null; tot.notes=notes; tot.summary=battleSummary(M.st,null,again?null:mul); r._spoils=tot;
  const leveled=rpgApplyLevelUps(hero);
  rpgSfxPlay(tot.gold>0?"rpg-coin":"rpg-victory"); if(leveled>0) setTimeout(()=>rpgSfxPlay("rpg-levelup"),450);
  r._pendingLevelUp=leveled>0; rpgLog("Battaglia vinta contro "+foes.map(u=>u.name).join(", ")+"."); notes.forEach(n=>rpgLog(n));
  teardown(); rpgGo("spoils");
}
function battleSummary(st,mi,mul){
  const ko=st.units.filter(u=>u.team==="a"&&!u.summoned&&!u.vip&&!u.alive).length, ids=(st.laws0||st.laws||[]);
  return {rounds:st.round||0,ko,amm:st.ammTot||0,condanne:st.condanne||0,laws:ids.map(id=>({id,name:(C.TAC_LAWS[id]||{}).name||id,ok:!(st.lawViol&&st.lawViol[id])})),bonus:mul?Math.round(mul.bonus*100):0,potions:st.potUsed||0};
}
function applyMissionVictory(hero,meta,fr){
  const r=STATE.rpg, st=M.st, id=meta.mission, mi=C.TAC_MISSIONS.findIndex(m=>m.id===id), MP=C.TAC_MAPS[id], tm=tms();
  r._tdone=r._tdone||[]; const again=!!(meta.id&&r._tdone.indexOf(meta.id)>=0);
  const first=!tm.cleared[id], grade=C.tacGradeOf(st), L=meta.L||hero.level, rank=meta.rank||(mi+1), mul=C.tacBattleMuls(st), rw=C.tacMissionReward(L,rank,grade,first);
  const tot={xp:again?0:Math.round(rw.xp*mul.xp),gold:again?0:Math.round(rw.gold*mul.gold),herbs:0,ore:0,loot:[]}; const pa=again?0:rw.pa, rep=again?0:rw.rep;
  const boss=!!(MP.obj&&MP.obj.k==="boss"), foes=st.units.filter(u=>!u.ally&&!u.summoned&&!u.fled&&!u.reinf);
  foes.forEach(u=>{ hero.kills=(hero.kills||0)+1; });
  if(!again){ try{ const dr=C.tacDropItem(Math.random,Math.max(1,rank),boss,rank>=6||grade>=2); if(dr) tot.loot.push(makeItem(dr)); if(boss&&first) giveStone(1); }catch(e){} }
  hero.xp+=tot.xp; hero.gold+=tot.gold; tot.loot.forEach(it=>r.inventory.push(it));
  const dm=rpgDerivedHero(hero,rpgInv()); hero.hp=Math.max(1,Math.round(fr*dm.maxHp));
  const rk0=C.tacRankOf(tm.rep).i; if(!again){ const c0=tm.cleared[id]; tm.cleared[id]={grade:Math.max(grade,c0?c0.grade:0),best:Math.min(st.round||99,c0&&c0.best?c0.best:99),n:(c0?c0.n:0)+1,rounds:st.round||0}; tm.rep+=rep; if(first){ try{ C.tacAddRep(tm,"custodi",2); }catch(e){} } }
  const rk1=C.tacRankOf(tm.rep);
  const notes=[], co=comp(); sweepEq(); const al=st.units.filter(u=>u.ally&&!u.summoned&&!u.vip), nF=st.units.filter(u=>!u.ally&&!u.summoned).length;
  al.forEach(u=>{ const acted=(u.acts||0)>0;
    if(u.main){ grantPa(hero,u,again,boss,false,nF,notes,1,pa); return; }
    const m=u.member&&co.m.find(x=>x.id===u.member); if(!m) return;
    m.hp=u.alive?Math.max(0.05,Math.min(1,u.hp/u.maxHp)):0.05; if(again) return;
    m.xp=(m.xp||0)+Math.round(tot.xp*(acted?0.9:0.5)); const up=C.tacMemberLevelUp(m); if(up>0) notes.push(m.name+" sale al livello "+m.level);
    grantPa(m,u,again,boss,false,nF,notes,1,pa); });
  if(meta.id){ r._tdone.push(meta.id); if(r._tdone.length>20) r._tdone.shift(); }
  r.battleLog.unshift({battle_key:uid(),enemy:C.TAC_MISSIONS[mi].title,boss,elite:false,depth:rank,outcome:"win",xp:tot.xp,gold:tot.gold,loot:tot.loot.map(l=>l.name),ts:Date.now(),tactical:true,mission:id});
  if(r.battleLog.length>200) r.battleLog.length=200;
  r._combatCellKey=null; r.combat=null; r.tbattle=null; tot.notes=notes;
  tot.summary=Object.assign(battleSummary(st,mi,mul),{mission:id,title:C.TAC_MISSIONS[mi].title,grade,par:MP.par||0,pa,rep,first,rank:rk1.rank.n,rankUp:rk1.i>rk0,rankTitle:rk1.rank.t,why:st.why,objName:(C.TAC_OBJS[(MP.obj||{}).k]||{}).name||""});
  r._spoils=tot;
  const leveled=rpgApplyLevelUps(hero);
  rpgSfxPlay(tot.gold>0?"rpg-coin":"rpg-victory"); if(leveled>0) setTimeout(()=>rpgSfxPlay("rpg-levelup"),450);
  r._pendingLevelUp=leveled>0; rpgLog("Incarico compiuto: "+C.TAC_MISSIONS[mi].title+" (grado "+C.TAC_GRADES[grade]+")."); notes.forEach(n=>rpgLog(n));
  teardown(); rpgGo("spoils");
}
function applyDefeat(hero,meta){
  const r=STATE.rpg; const dn=rpgDungeon(hero.dungeonId), depthNow=hero.depth;
  if(meta&&(meta.mission||meta.enc)){
    if(meta.mission){ const ch=C.tacChapterOf(meta.mission); if(ch) ch.lose.forEach(l=>{ const w=whoLabel(l.who); rpgLog((w?w+": ":"")+l.text); }); }
    const lost=Math.floor((hero.gold||0)*0.1); hero.gold-=lost; hero.hp=Math.max(1,Math.floor(rpgDerivedHero(hero,rpgInv()).maxHp*0.4));
    r.tbattle=null; r.combat=null; r._combatCellKey=null; teardown(); rpgSfxPlay("rpg-defeat");
    rpgLog((meta.enc?"Lo scontro è perso. Ti rialzi a fatica":"L'incarico è fallito. I Custodi ti riportano alla Gilda")+(lost?" e trattengono 🪙"+lost+" per le spese.":".")); rpgGo("guild"); return;
  }
  hero.deaths=(hero.deaths||0)+1;
  r.tbattle=null; r.combat=null; r._combatCellKey=null; teardown();
  if(dn&&dn.lethal){ hero.depth=1; hero._floorStack=[]; hero.hp=1; r.dungeonMap=null; rpgSfxPlay("rpg-defeat"); rpgLog("Il Dungeon delle Divinità non perdona: la discesa finisce qui. Torni a Hollowmark."); rpgGo("dead"); return; }
  hero.depth=hero.checkpointDepth||1; hero.hp=Math.max(1,Math.floor(rpgDerivedHero(hero,rpgInv()).maxHp*0.5)); r.dungeonMap=null; hero._floorStack=[];
  rpgSfxPlay("rpg-defeat"); const cost=20+depthNow*4;
  if(hero.gold>=cost){ hero.gold-=cost; rpgLog("Sei caduto nell'oscurità. Il Tempio ti richiama in vita per 🪙"+cost+"; ti risvegli al checkpoint."); } else rpgLog("Sei caduto nell'oscurità. Ti risvegli a Hollowmark, al checkpoint.");
  rpgGo("dead");
}
function retreat(){
  const r=STATE.rpg, hero=r.hero, st=M.st, meta=M.meta, hu=st.units.find(u=>u.main), fr=hu?hu.hp/hu.maxHp:1;
  hero.atkBonus=0; hero.acBonus=0; payPotions(hero,st); hero.hp=Math.max(1,Math.round(fr*rpgDerivedHero(hero,rpgInv()).maxHp));
  const lost=Math.floor((hero.gold||0)*0.1); hero.gold-=lost;
  r.tbattle=null; r.combat=null; r._combatCellKey=null; teardown();
  rpgLog("Ti ritiri dalla battaglia"+(lost?" e lasci 🪙"+lost+" per coprire la fuga.":".")); rpgGo(meta&&(meta.mission||meta.enc)?"guild":"dungeon");
}
function abort(){ if(M) teardown(); }
/* ---------- bacheca degli Incarichi (Gilda) e riepilogo ---------- */
const TB_TCOL={s:"#6a6670",g:"#4f6a3a",a:"#2f6670",r:"#7c7468",f:"#2f5a30",w:"#245059",d:"#17323f",p:"#4b5436",i:"#7aa4b5",b:"#a8441e",l:"#d4501a",t:"#8a2a1c",c:"#9a917f",v:"#07060b"};
function thumbOf(id){
  const M0=C.TAC_MAPS[id], S=7, cv=document.createElement("canvas"); cv.width=M0.w*S; cv.height=M0.h*S; cv.className="tb-th"; const g=cv.getContext("2d");
  for(let y=0;y<M0.h;y++)for(let x=0;x<M0.w;x++){ const ch=M0.t[y][x], z=+M0.z[y][x]||0; g.fillStyle=TB_TCOL[ch]||"#6a6670"; g.fillRect(x*S,y*S,S,S); if(ch!=="v"){ g.fillStyle="rgba(255,255,255,"+(z*0.07)+")"; g.fillRect(x*S,y*S,S,S); } }
  const dot=(c,col)=>{ g.fillStyle=col; g.fillRect(c[0]*S+1,c[1]*S+1,S-2,S-2); };
  (M0.d||M0.a||[]).forEach(c=>dot(c,"#6aa0ff")); M0.e.forEach(c=>dot(c,"#e0463c"));
  const o=M0.obj||{}; C.tacObjCells(o).forEach(c=>dot(c,o.k==="conquista"?"#ffd860":"#7dffb0")); if(o.vip) dot(o.vip,"#fff");
  cv.setAttribute("role","img"); cv.setAttribute("aria-label","Mappa: "+M0.name); return cv;
}
const GRADE_COL=["#8a8a8a","#6aa0ff","#7dffb0","#ffd860"];
function medal(g,big){ const m=$("span","tb-med"+(big?" big":""),C.TAC_GRADES[g]); m.style.borderColor=GRADE_COL[g]; m.style.color=GRADE_COL[g]; m.setAttribute("aria-label","Grado "+C.TAC_GRADES[g]); return m; }
function briefing(mi){
  const T=C.TAC_MISSIONS[mi], M0=C.TAC_MAPS[T.id], tm=tms(), cl=tm.cleared[T.id], hero=rpgHero(), L=hero.level, rank=mi+1, ob=C.TAC_OBJS[(M0.obj||{}).k||"annienta"], law=M0.law&&C.TAC_LAWS[M0.law];
  const rw=C.tacMissionReward(L,rank,cl?Math.min(3,cl.grade+1):0,!cl);
  const card=$("div","tb-brief"); card.setAttribute("role","dialog"); card.setAttribute("aria-label",T.title);
  card.innerHTML='<h3>'+esc(T.title)+'</h3><div class="tb-cl">'+esc(T.client)+'</div><p>'+esc(T.brief)+'</p>'
    +'<p><b>'+ob.icon+' '+esc(ob.name)+'.</b> '+esc(ob.long)+'</p>'
    +(law?'<p><b>⚖ '+esc(law.name)+'.</b> '+esc(law.rule)+' <i>'+esc(law.why)+'</i></p>':'<p>Nessuna legge in vigore all\'inizio dello scontro.</p>')
    +'<p class="tb-tip">Consiglio: '+esc(T.tip)+'</p>'
    +'<p>Ricompensa'+(cl?' (ripetizione)':' (prima volta)')+': <b>'+rw.xp+' PE</b>, <b>🪙 '+rw.gold+'</b>, <b>'+rw.pa+' PA</b>, <b>'+rw.rep+' reputazione</b>. Un grado alto e il rispetto delle leggi aumentano i premi.</p>';
  const row=$("div","tb-row"); const go=btn("Accetta l'incarico","Accetta",()=>{ closeBoardModal(); const ch=C.tacChapterOf(T.id), cs=campSt(); if(ch&&!cs.seen[T.id]){ cs.seen[T.id]=1; try{persist();}catch(e){} dlg(ch.intro,"Capitolo "+ch.chapter+": "+ch.title,()=>{ startMission(T.id); }); } else startMission(T.id); },"tb-btn"); const no=btn("Chiudi","Chiudi",closeBoardModal,"tb-btn cx");
  row.append(no,go); card.appendChild(row); return card;
}
let boardModal=null;
function closeBoardModal(){ if(boardModal){ boardModal.remove(); boardModal=null; } }
function openBoardModal(card){ closeBoardModal(); const m=$("div","tb-modal"); m.appendChild(card); m.addEventListener("pointerdown",e=>{ if(e.target===m) closeBoardModal(); }); document.body.appendChild(m); boardModal=m; }
function guildBoard(){
  ensureCss(); migrate(); const tm=tms(), rk=C.tacRankOf(tm.rep), root=$("div","tb-wrap");
  const pct=rk.next?Math.round(100*(tm.rep-rk.rank.rep)/(rk.next.rep-rk.rank.rep)):100;
  root.appendChild($("div","tb-rank",'<div class="tb-rt"><b>⚖ Incarichi dei Custodi</b><span>Rango: '+esc(rk.rank.n)+' · '+esc(rk.rank.t)+'</span></div><div class="tb-bar"><i style="width:'+pct+'%"></i></div><small>Reputazione '+tm.rep+(rk.next?' / '+rk.next.rep+' per «'+esc(rk.next.n)+'»':' (rango massimo)')+'</small>'));
  if(!enabled()){ root.appendChild($("p","tb-note","La Battaglia Tattica è spenta: attivala da Dungeon per accettare gli incarichi.")); return root; }
  if(STATE.rpg.tbattle){ const b=btn("Riprendi la battaglia in corso","Riprendi",()=>rpgGo("combat"),"tb-btn"); b.style.margin="6px 0"; root.appendChild(b); }
  const hero=rpgHero(), L=hero.level;
  C.TAC_MISSIONS.forEach((T,mi)=>{
    const M0=C.TAC_MAPS[T.id], open=C.tacMissionUnlocked(tm,mi), cl=tm.cleared[T.id], ob=C.TAC_OBJS[(M0.obj||{}).k||"annienta"], law=M0.law&&C.TAC_LAWS[M0.law], rw=C.tacMissionReward(L,mi+1,0,!cl);
    const card=$("button","tb-card"+(open?"":" lock")); card.type="button"; card.setAttribute("aria-label",T.title+(open?"":" (bloccato)"));
    card.appendChild(thumbOf(T.id));
    const body=$("div","tb-body"); body.innerHTML='<b class="tb-t">'+(open?"":"🔒 ")+esc(T.title)+'</b><span class="tb-cl">'+esc(T.client)+'</span>'
      +'<span class="tb-chips"><i>'+ob.icon+' '+esc(ob.name)+'</i>'+(law?'<i>⚖ '+esc(law.name)+'</i>':'')+'<i>'+"★".repeat(Math.min(5,Math.ceil((mi+1)/2)))+'</i></span>'
      +'<span class="tb-rw">'+(open?rw.xp+' PE · 🪙 '+rw.gold+' · '+rw.pa+' PA':'Completa «'+esc(C.TAC_MISSIONS[mi-1].title)+'»')+'</span>';
    card.appendChild(body); if(cl) card.appendChild(medal(cl.grade));
    card.onclick=()=>{ if(!open){ gtoast("Completa prima l'incarico precedente."); return; } openBoardModal(briefing(mi)); };
    root.appendChild(card);
  });
  return root;
}
function summaryNode(sp){
  const s=sp.summary; if(!s) return null; const box=$("div","tb-sum");
  const rows=[]; if(s.mission) rows.push(["Obiettivo",s.objName||"Compiuto"]);
  rows.push(["Giri",String(Math.max(1,s.rounds))+(s.par?" (limite per il grado: "+s.par+")":"")],["Caduti",String(s.ko)],["Ammonizioni",String(s.amm)+(s.condanne?" · "+s.condanne+" condanne":"")]);
  if(s.laws&&s.laws.length){ rows.push(["Leggi rispettate",s.laws.filter(l=>l.ok).length+"/"+s.laws.length+(s.bonus?" · premi +"+s.bonus+"%":"")]); const bad=s.laws.filter(l=>!l.ok); if(bad.length) rows.push(["Leggi violate",bad.map(l=>l.name).join(", ")]); }
  if(s.potions) rows.push(["Pozioni usate",String(s.potions)]);
  if(s.mission){ rows.push(["Punti Abilità","+"+s.pa+" a chi ha combattuto"],["Reputazione","+"+s.rep+" · "+s.rank]); }
  if(s.mission){ const h=$("div","tb-gr"); h.appendChild(medal(s.grade,true)); h.appendChild($("span",null,"Grado "+C.TAC_GRADES[s.grade]+(s.first?" · prima volta":""))); box.appendChild(h); }
  const tb=$("table"); rows.forEach(r=>{ const tr=$("tr"); tr.appendChild($("td",null,esc(r[0]))); tr.appendChild($("td",null,esc(r[1]))); tb.appendChild(tr); }); box.appendChild(tb);
  if(s.mission&&s.first){ const ch=C.tacChapterOf(s.mission); if(ch){ box.appendChild(storyBlock(ch)); if(s.mission==="trono_10"){ const eb=btn("Leggi l'epilogo","Epilogo",()=>dlg(C.TAC_CAMP.epilogue,"Epilogo"),"tb-btn"); box.appendChild(eb); } } }
  if(s.rankUp) box.appendChild($("div","tb-up","Nuovo rango nella Gilda: "+esc(s.rank)+" · «"+esc(s.rankTitle)+"»"));
  return box;
}


function toggleCard(){ const on=enabled(); return el("div",{class:"pixel-stat-box",style:"padding:12px;margin-bottom:10px;border:1px solid var(--rpg-bronze)"},
  el("div",{class:"rpg-dungeon-name"},"⚔ Battaglia Tattica: "+(on?"attiva":"spenta")),
  el("div",{class:"muted small"},"Combattimento a griglia isometrica con tempo di carica, direzione, quote, mestieri e abilità. Con la tua Compagnia di reclute (e i Gregari se serve) scendi in 3 o 4. Spegnila per tornare al combattimento classico 1 contro 1. In battaglia i punti ferita usano una scala propria, più ampia: la salute in percentuale resta quella del tuo eroe."),
  el("button",{class:"pixel-btn"+(on?" ghost":""),style:"margin-top:8px",onclick:()=>{setEnabled(!on);rpgGo("dungeonSelect");}},on?"Passa al combattimento classico":"Attiva la Battaglia Tattica")); }
return {__pkg:1,world:MRTAC_WORLD,startMission,guildBoard,summaryNode,itemTeachLine:itemTeachLine,giveStone,makeItem,sweepEq,view,startFromDungeon,enabled,setEnabled,abort,settings,toggleCard,companyView,setCompanyTab,migrate,healCompany,deployed,needsMigration,
  get M(){return M;}, dbg:{auto:()=>M&&auto(),clone,exec:c=>M&&exec(c),pump:()=>pump(),setMode:m=>M&&setMode(m),tap:(x,y)=>M&&onTap({x,y,unit:C.tacAt(M.st,x,y)}),finish:()=>finish(),confirm:()=>confirm()}};
})();

