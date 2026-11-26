"""Kategori ud fra nøgleord. Bruges når varen ikke kan matches sikkert til Rema's afdelinger."""
import re

CATEGORIES = [
    "Kød & fisk", "Mejeri & ost", "Frugt & grønt", "Brød & bager", "Køl & pålæg", "Kolonial",
    "Frost", "Drikkevarer", "Slik & snacks", "Husholdning", "Personlig pleje", "Baby", "Non-food", "Andet",
]

# Et ord matcher starten af et ord ('kylling' -> 'kyllingebryst', men 'laks' rammer ikke 'Selaks').
# *ord matcher slutningen af et ord (*ost -> 'skæreost'). =ord matcher kun hele ordet (=is, =te).
# Rækkefølgen betyder noget: første træf vinder.
RULES = [
    ("Non-food", "legetøj tøj strømper sokker værktøj lampe pynt dekoration julepynt lametta gryde =pande tallerken "
                 "krus elektronik oplader kabel maskine spil puslespil bamse plaid pude håndklæde malebog tusser "
                 "hjemmesko striktrøje *gran juletræ nordmann gavepapir støvsuger spejl makeup køkkenapparat *apparater "
                 "figur *figur knallert julekugle *lyskæde lyskæde termokande kande *sæt sengetøj dyne hovedpude "
                 "tæppe =sko *sko støvler jakke bukser *tøj handsker hue vanter skål *skåle =glas *glas vase bestik kniv *knive "
                 "airfryer kaffemaskine blender mikser brødrister elkedel *højttaler høretelefoner tablet fjernsyn =tv "
                 "=ur *ure smykke parfume *parfume eau"),
    ("Frost", "frost frossen frosne =is iskasse isvaffel magnum solero pommes"),
    ("Baby", "=ble bleer babymad modermælk libero pampers"),
    ("Personlig pleje", "shampoo balsam tandpasta tandbørste zendium deodorant =deo sæbe barber hudpleje "
                        "ansigtscreme håndcreme bodylotion =bind tampon"),
    ("Husholdning", "hundemad hundesticks *sticks kattemad kattegrus =hund dentastick vaskemiddel opvask toiletpapir køkkenrulle rengøring skyllemiddel affaldspose stanniol bagepapir "
                    "batteri *batterier servietter vådservietter stearinlys bloklys *lys papir"),
    ("Drikkevarer", "=øl julebryg pilsner =vin *vin hvidvin cava champagne prosecco sodavand cola pepsi kondi juice saft vand "
                    "danskvand kaffe =te energy energi monster shots snaps akvavit aquavit gløgg baileys likør vodka "
                    "gin whisky =rom cider"),
    ("Slik & snacks", "chokolade *chokolade slik chips snacks vingummi lakrids kiks småkager konfekt marcipan nødder "
                      "popcorn flødeboller pebernødder toffifee proteinbar"),
    ("Køl & pålæg", "pålæg leverpostej postej sylte spegepølse salami skinke hummus færdigret dip remoulade "
                    "pizza kebab"),
    ("Kød & fisk", "kylling *kylling okse svin gris flæsk *flæsk kalv =lam hakket hakkekød bøf *steg medister pølse "
                   "*pølser frikadelle *frikadeller bacon =and ande kalkun fisk laks torsk rejer =tun sild =kam ribben "
                   "spareribs schnitzel mørbrad *mørbrad culotte entrecote rødspætte"),
    ("Mejeri & ost", "mælk *mælk *ost oste smør yoghurt skyr fløde cremefine creme kvark æg smørbar feta mozzarella "
                     "parmesan brie philadelphia cheddar"),
    ("Frugt & grønt", "æble *æble æbler *æbler pære banan appelsin citron mandarin klementin vindrue druer bær "
                      "*bær tomat tomater agurk salat kartof løg gulerød gulerødder broccoli blomkål kål *kål "
                      "peberfrugt squash avocado *avocadoer champignon svampe frugt grønt krydderurter dadler granatæble"),
    ("Brød & bager", "brød *brød rugbrød boller toast bagel croissant wienerbrød kage *kager flutes pitabrød tortilla"),
    ("Kolonial", "pasta =ris grødris jasminris basmatiris risotto =mel sukker olie *olie eddike ketchup mayonnaise sennep konserves dåse bønner linser "
                 "müsli havregryn cornflakes cruesli morgenmad marmelade syltetøj honning krydderi kanel bouillon "
                 "sauce sovs suppe nudler"),
]


def _rx(words):
    alts = []
    for w in words.split():
        if w.startswith("*"):
            alts.append(re.escape(w[1:]) + r"\b")       # slutningen af et ord
        elif w.startswith("="):
            alts.append(r"\b" + re.escape(w[1:]) + r"\b")  # helt ord
        else:
            alts.append(r"\b" + re.escape(w))           # starten af et ord
    return re.compile("|".join(alts), re.I)


_COMPILED = [(c, _rx(w)) for c, w in RULES]


_PRICE_WORDS = re.compile(r"\S*pris\S*", re.I)   # "Før-pris", "Normalpris", "Kg-pris" giver falske træf
_CL = re.compile(r"\b\d+\s*cl\b", re.I)


def categorize(heading, desc="", catalog_label=""):
    if "nonfood" in (catalog_label or "").lower().replace("-", "").replace(" ", ""):
        return "Non-food"
    clean_desc = _PRICE_WORDS.sub(" ", desc or "")
    for text in (heading or "", f"{heading} {clean_desc}"):
        for cat, rx in _COMPILED:
            if rx.search(text):
                return cat
    if _CL.search(clean_desc):
        return "Drikkevarer"   # vin, spiritus og sodavand angives i cl
    return "Andet"
