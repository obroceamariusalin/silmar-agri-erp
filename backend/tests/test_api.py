import io
from decimal import Decimal

import openpyxl
import pytest
from docx import Document

import models
from database import SessionLocal
from tests.conftest import cnp_valid
from validators import valideaza_cnp, valideaza_cui


# ------------------------------------------------------------------ Validatori
def test_cnp_si_cui():
    assert valideaza_cnp(cnp_valid("180010112345"))
    assert not valideaza_cnp("1800101123450" if not valideaza_cnp("1800101123450") else "1800101123451")
    assert valideaza_cui("49659242")       # CUI Silmar
    assert valideaza_cui("RO49659242".removeprefix("RO"))
    assert not valideaza_cui("49659243")


# ------------------------------------------------------------------ Autentificare
def test_fara_login_401(anonim):
    anonim.cookies.clear()
    r = anonim.get("/api/arendasi")
    assert r.status_code == 401
    assert "autentificat" in r.json()["detail"]


def test_login_gresit(anonim):
    r = anonim.post("/api/auth/login", json={"username": "admin", "password": "gresit"})
    assert r.status_code == 401


def test_me(client):
    r = client.get("/api/auth/me")
    assert r.status_code == 200
    assert r.json()["user"]["username"] == "admin"
    assert r.json()["config"]["kg_per_ha"] == 600


def test_pagini_statice(anonim):
    assert anonim.get("/").status_code == 200
    assert anonim.get("/login").status_code == 200


# ------------------------------------------------------------------ Arendași
def test_creare_cu_validari(client):
    r = client.post("/api/arendasi", json={"nume_complet": "Ion Popescu", "cnp": "1234567890123"})
    assert r.status_code == 422
    assert "CNP" in r.json()["detail"]

    r = client.post("/api/arendasi", json={"nume_complet": "Ion Popescu", "cnp": "", "adresa": "Comuna Argetoaia, Sat X"})
    assert r.status_code == 201, r.text
    assert r.json()["cnp"] is None
    assert r.json()["localitate"] == "Comuna Argetoaia"

    cnp = cnp_valid("180010112345")
    r = client.post("/api/arendasi", json={
        "nume_complet": "Maria Ionescu", "cnp": cnp,
        "nr_data_contract": "12/01.03.2020", "durata_contract": "7",
        "terenuri": [
            {"tarlaua": "129", "parcela": "12/1", "suprafata_ha": "0,29"},
            {"tarlaua": "130", "parcela": "4", "suprafata_ha": 0.1},
        ],
    })
    assert r.status_code == 201, r.text
    d = r.json()
    assert d["suprafata_totala"] == 0.39       # fără 0.39000000000000007
    assert d["data_expirare"] == "2027-03-01"

    r = client.post("/api/arendasi", json={"nume_complet": "Alt Om", "cnp": cnp})
    assert r.status_code == 409


def test_suprafata_invalida(client):
    om = client.post("/api/arendasi", json={"nume_complet": "Test Suprafata"}).json()
    for val, cuvant in [("-1", "mai mare"), ("abc", "număr"), ("0.123456", "zecimale")]:
        r = client.post(f"/api/arendasi/{om['id']}/terenuri", json={"tarlaua": "1", "parcela": "2", "suprafata_ha": val})
        assert r.status_code == 422 and cuvant in r.json()["detail"], r.text
    r = client.post(f"/api/arendasi/{om['id']}/terenuri", json={"tarlaua": "<script>", "parcela": "2", "suprafata_ha": 1})
    assert r.status_code == 422


def test_teren_plata_preferinta_returneaza_dosarul(client):
    om = client.post("/api/arendasi", json={"nume_complet": "Dosar Complet"}).json()
    d = client.post(f"/api/arendasi/{om['id']}/terenuri", json={"tarlaua": "1", "parcela": "1", "suprafata_ha": 1.5}).json()
    assert d["suprafata_totala"] == 1.5
    teren_id = d["terenuri"][0]["id"]

    d = client.patch(f"/api/terenuri/{teren_id}", json={"suprafata_ha": "2"}).json()
    assert d["suprafata_totala"] == 2.0

    d = client.post(f"/api/arendasi/{om['id']}/preferinte", json={"anul_agricol": 2026, "tip_cereala": "porumb"}).json()
    assert d["preferinte"][0]["tip_cereala"] == "porumb"

    d = client.post(f"/api/arendasi/{om['id']}/plati", json={"cantitate_kg": 500, "anul_agricol": 2026}).json()
    assert d["plati"][0]["produs"] == "porumb"

    b = client.get(f"/api/arendasi/{om['id']}/bilant?an=2026").json()
    assert b["total_de_plata_kg"] == 1200 and b["rest_de_plata_kg"] == 700

    r = client.post("/api/arendasi/plata-totala-multipla", json={"ids": [om["id"]], "an": 2026})
    assert r.status_code == 200 and r.json()["procesati"] == 1
    b = client.get(f"/api/arendasi/{om['id']}/bilant?an=2026").json()
    assert b["rest_de_plata_kg"] == 0

    r = client.post("/api/arendasi/preferinte-multiple", json={"ids": [om["id"], 999999], "anul_agricol": 2027, "tip_cereala": "grau"})
    assert r.json()["actualizati"] == 1

    assert client.delete(f"/api/plati/{d['plati'][0]['id']}").status_code == 200
    assert client.delete(f"/api/terenuri/{teren_id}").json()["terenuri"] == []
    assert client.delete(f"/api/arendasi/{om['id']}").status_code == 200
    assert client.get(f"/api/arendasi/{om['id']}").status_code == 404


def test_plata_in_bani_si_borderou(client):
    om = client.post("/api/arendasi", json={"nume_complet": "Plata In Bani", "terenuri": [
        {"tarlaua": "1", "parcela": "1", "suprafata_ha": "1"}]}).json()   # 600 kg datorat
    client.post(f"/api/arendasi/{om['id']}/preferinte", json={"anul_agricol": 2030, "tip_cereala": "bani"})

    # lipsește prețul -> eroare clară
    r = client.post(f"/api/arendasi/{om['id']}/plati", json={"tip_plata": "bani", "suma_lei": 100, "anul_agricol": 2030})
    assert r.status_code == 422 and "prețul" in r.json()["detail"]

    # sumă + preț -> kg echivalent calculat (220 lei / 1,10 = 200 kg)
    d = client.post(f"/api/arendasi/{om['id']}/plati", json={"tip_plata": "bani", "suma_lei": "220", "pret_lei_kg": "1,10", "anul_agricol": 2030}).json()
    p = d["plati"][-1]
    assert p["tip_plata"] == "bani" and p["produs"] == "bani" and p["cantitate_kg"] == 200 and p["suma_lei"] == 220

    # plata completă în bloc pentru cei pe bani cere preț
    r = client.post("/api/arendasi/plata-totala-multipla", json={"ids": [om["id"]], "an": 2030})
    assert r.status_code == 400 and "prețul" in r.json()["detail"]
    r = client.post("/api/arendasi/plata-totala-multipla", json={"ids": [om["id"]], "an": 2030, "pret_lei_kg": "1.10"})
    assert r.json()["procesati"] == 1
    b = client.get(f"/api/arendasi/{om['id']}/bilant?an=2030").json()
    assert b["rest_de_plata_kg"] == 0

    wb = openpyxl.load_workbook(io.BytesIO(client.get("/api/rapoarte/borderou?an=2030").content))
    ws = wb["Bani 2030"]
    rand = next(r for r in ws.iter_rows(min_row=6, values_only=True) if r[1] == "Plata In Bani")
    # 600 kg × 1,10 = 660 lei brut; ded. 40% -> 396; impozit 39,60; net 620,40; TVA 68,24; primit 688,64
    assert rand[4] == 600 and rand[5] == 1.1 and rand[6] == 660
    assert rand[8] == 39.6 and rand[9] == 620.4 and rand[11] == 688.64 and rand[12] == 660
    client.delete(f"/api/arendasi/{om['id']}")


def test_reziliere_deces_cu_mostenitor(client):
    cnp_mama = cnp_valid("245030312345")
    cnp_fiica = cnp_valid("275060612345")
    om = client.post("/api/arendasi", json={
        "nume_complet": "Iovinceanu Ileana", "cnp": cnp_mama, "adresa": "Com.Argetoaia, Jud.Dolj",
        "nr_data_contract": "152/26.04.2024", "ci_seria": "dz", "ci_numar": "111111",
        "terenuri": [{"tarlaua": "10", "parcela": "1", "suprafata_ha": "1,5"},
                     {"tarlaua": "11", "parcela": "2", "suprafata_ha": "0,5"}],
    }).json()
    assert om["ci_seria"] == "DZ"
    t1, t2 = (t["id"] for t in om["terenuri"])

    cerere = {
        "motiv_tip": "deces", "motiv_text": "decesului arendatorului Iovinceanu Ileana", "data_reziliere": "2026-05-01",
        "semnatar": {"nume_complet": "Iovinceanu Elvira", "cnp": cnp_fiica, "adresa": "Sat Argetoaia, nr. 113",
                     "ci_seria": "DZ", "ci_numar": "641070"},
    }
    # actul adițional (fără modificări în baza de date)
    r = client.post(f"/api/arendasi/{om['id']}/reziliere/act", json=cerere)
    assert r.status_code == 200
    text = "\n".join(p.text for p in Document(io.BytesIO(r.content)).paragraphs)
    assert "Intre doamna Iovinceanu Elvira domiciliată Sat Argetoaia, nr. 113" in text
    assert "CI seria DZ, nr. 641070" in text
    assert "REZILIEREA de comun acord a Contractului de arendare nr. 152 / 26.04.2024 ca urmare a decesului arendatorului Iovinceanu Ileana." in text
    assert "începând cu data de 01.05.2026" in text
    assert client.get(f"/api/arendasi/{om['id']}").json()["stare"] == "activ"

    # reziliere + moștenire: dosar nou pentru fiică, cu terenurile mamei
    cerere["transfer"] = {"nou": {**cerere["semnatar"], "nr_data_contract": "200/02.05.2026"}}
    r = client.post(f"/api/arendasi/{om['id']}/reziliere", json=cerere)
    assert r.status_code == 200, r.text
    vechi, nou = r.json()["arendas"], r.json()["nou"]
    assert vechi["stare"] == "reziliat" and vechi["status_contract"] == "reziliat" and vechi["terenuri"] == []
    assert vechi["data_reziliere"] == "2026-05-01"
    assert nou["nume_complet"] == "Iovinceanu Elvira" and nou["arendas_precedent_id"] == om["id"]
    assert {t["id"] for t in nou["terenuri"]} == {t1, t2} and nou["suprafata_totala"] == 2.0

    ist = client.get(f"/api/arendasi/{nou['id']}/istoric-terenuri").json()
    assert len(ist) == 2 and ist[0]["de_la_nume"] == "Iovinceanu Ileana" and ist[0]["tarlaua"] in ("10", "11")

    # contract nou pentru moștenitoare, cu terenurile preluate
    r = client.get(f"/api/arendasi/{nou['id']}/contract")
    text = "\n".join(p.text for p in Document(io.BytesIO(r.content)).paragraphs)
    assert "Iovinceanu Elvira" in text and "15000 mp" in text and "5000 mp" in text and "2.00" in text

    # dosarul reziliat nu mai apare în tabelul pentru primărie
    tabel = Document(io.BytesIO(client.get("/api/rapoarte/tabel-primarie").content)).tables[0]
    nume = [row.cells[1].text for row in tabel.rows]
    assert "Iovinceanu Elvira" in nume and "Iovinceanu Ileana" not in nume

    assert client.post(f"/api/arendasi/{om['id']}/reziliere", json=cerere).status_code == 400  # deja reziliat
    assert client.post(f"/api/arendasi/{om['id']}/reactivare").json()["stare"] == "activ"
    client.delete(f"/api/arendasi/{nou['id']}")
    client.delete(f"/api/arendasi/{om['id']}")


def test_reziliere_renuntare_si_transfer_partial(client):
    a = client.post("/api/arendasi", json={"nume_complet": "Vanzator Teren", "terenuri": [
        {"tarlaua": "1", "parcela": "1", "suprafata_ha": 1}, {"tarlaua": "2", "parcela": "2", "suprafata_ha": 2}]}).json()
    b = client.post("/api/arendasi", json={"nume_complet": "Cumparator Teren"}).json()
    r = client.post(f"/api/arendasi/{a['id']}/transfer-terenuri",
                    json={"existent_id": b["id"], "teren_ids": [a["terenuri"][0]["id"]], "motiv": "vânzare"})
    assert r.status_code == 200
    assert r.json()["arendas"]["suprafata_totala"] == 2 and r.json()["nou"]["suprafata_totala"] == 1
    assert r.json()["arendas"]["stare"] == "activ"
    r = client.post(f"/api/arendasi/{a['id']}/transfer-terenuri", json={"existent_id": a["id"]})
    assert r.status_code == 400
    r = client.post(f"/api/arendasi/{a['id']}/reziliere", json={"motiv_tip": "renuntare", "motiv_text": ""})
    assert r.status_code == 422 and "motivul" in r.json()["detail"]
    r = client.post(f"/api/arendasi/{a['id']}/reziliere", json={"motiv_tip": "renuntare", "motiv_text": "dorinței arendatorului de a nu mai arenda terenul"})
    assert r.json()["arendas"]["stare"] == "reziliat" and r.json()["nou"] is None
    client.delete(f"/api/arendasi/{a['id']}")
    client.delete(f"/api/arendasi/{b['id']}")


def test_plata_arendas_inexistent(client):
    r = client.post("/api/arendasi/999999/plati", json={"cantitate_kg": 1, "anul_agricol": 2026})
    assert r.status_code == 404


# ------------------------------------------------------------------ Documente cu date incomplete
@pytest.fixture
def date_incomplete():
    with SessionLocal() as db:
        om = models.Arendas(nume_complet="Om Cu Date Lipsa", cnp=None, adresa=None,
                            nr_data_contract=None, durata_contract=None)
        om.terenuri = [
            models.Teren(tarlaua=None, parcela=None, suprafata_ha=Decimal("1.2345")),
            models.Teren(tarlaua="5", parcela="7", suprafata_ha=None),
        ]
        db.add(om)
        db.add(models.Arendas(nume_complet="Fara Terenuri"))
        db.commit()
        yield om.id
        db.delete(db.get(models.Arendas, om.id))
        db.commit()


def test_tabel_primarie_date_incomplete(client, date_incomplete):
    r = client.get("/api/rapoarte/tabel-primarie")
    assert r.status_code == 200
    doc = Document(io.BytesIO(r.content))
    text = "\n".join(c.text for row in doc.tables[0].rows for c in row.cells)
    assert "Om Cu Date Lipsa" in text and "None" not in text
    assert "1.2345" in text


def test_borderou_si_csv(client, date_incomplete):
    r = client.get("/api/rapoarte/borderou?an=2026")
    assert r.status_code == 200
    wb = openpyxl.load_workbook(io.BytesIO(r.content))
    assert wb.sheetnames == ["Grâu 2026", "Porumb 2026", "Bani 2026"]
    r = client.get("/api/rapoarte/arendasi.csv?an=2026")
    assert r.status_code == 200 and r.content.startswith(b"\xef\xbb\xbf")


def test_contract_rapid(client):
    r = client.post("/api/contracte/rapid", json={
        "nume": "ion popescu", "cnp": cnp_valid("180010112345"), "adresa": "Sat {{X}}",
        "terenuri": [{"tarla": "129", "parcela": "3", "ha": "0,29"}, {"tarla": "", "parcela": "", "ha": ""}],
    })
    assert r.status_code == 200, r.text
    doc = Document(io.BytesIO(r.content))
    text = "\n".join(p.text for p in doc.paragraphs)
    assert "2900 mp" in text            # bug-ul vechi: 2899 mp
    assert "J2024000482163" in text and "J16/482/2024" not in text
    # toate terenurile încep din aceeași coloană (fără spațiu în plus doar pe primul rând)
    lista = next(p.text for p in doc.paragraphs if "Tarlaua 129" in p.text)
    assert all(linie.startswith("- Tarlaua") for linie in lista.split("\n")), repr(lista)
    # niciun text completat de aplicație nu rămâne în alt font decât Times New Roman
    import zipfile
    xml = zipfile.ZipFile(io.BytesIO(r.content)).read("word/document.xml").decode()
    assert "Roboto" not in xml
    assert "domnul" in text and "Ion Popescu" in text
    assert "{{NUME}}" not in text and "{{HA}}" not in text and "0.29" in text


def test_jurnal(client):
    r = client.post("/api/jurnal", json={"data_operatiune": "2026-04-01", "tarla_parcela": "T129", "lucrare": "Arat"})
    assert r.status_code == 201
    assert client.post("/api/jurnal", json={"data_operatiune": "nu", "tarla_parcela": "", "lucrare": ""}).status_code == 422
    assert any(j["lucrare"] == "Arat" for j in client.get("/api/jurnal").json())
    assert client.delete(f"/api/jurnal/{r.json()['id']}").status_code == 200


def test_document_alt_arendas_interzis(client):
    r = client.delete("/api/arendasi/1/documente", params={"public_id": "2_buletin", "resource_type": "image"})
    assert r.status_code == 403


def test_an_agricol_curent():
    from datetime import date
    from services.calcule import an_agricol_curent
    assert an_agricol_curent(date(2026, 9, 30)) == 2026   # încă sezonul 2026 (recolta)
    assert an_agricol_curent(date(2026, 10, 1)) == 2027   # după recoltă: sezonul 2027
    assert an_agricol_curent(date(2026, 11, 30)) == 2027
    assert an_agricol_curent(date(2027, 3, 15)) == 2027


def test_magazie_situatie_si_report(client):
    om = client.post("/api/arendasi", json={"nume_complet": "Magazie Test", "terenuri": [
        {"tarlaua": "1", "parcela": "1", "suprafata_ha": "2"}]}).json()           # 1200 kg datorat
    # anul 2029: intrare 10.000 kg grâu, arendă 500 kg, vânzare 3.000 kg la 1,10
    assert client.post("/api/magazie/miscari", json={"an_agricol": 2029, "data": "2029-07-10", "tip": "intrare", "produs": "grau", "cantitate_kg": "10000"}).status_code == 201
    client.post(f"/api/arendasi/{om['id']}/plati", json={"cantitate_kg": 500, "anul_agricol": 2029})
    r = client.post("/api/magazie/miscari", json={"an_agricol": 2029, "data": "2029-08-01", "tip": "vanzare", "produs": "grau", "cantitate_kg": "3000"})
    assert r.status_code == 422 and "prețul" in r.json()["detail"]
    v = client.post("/api/magazie/miscari", json={"an_agricol": 2029, "data": "2029-08-01", "tip": "vanzare", "produs": "grau",
                                                "cantitate_kg": "3000", "pret_lei_kg": "1,10", "partener": "Cerealcom"}).json()
    # sămânța se ține separat
    assert client.post("/api/magazie/miscari", json={"an_agricol": 2029, "data": "2029-07-12", "tip": "intrare", "produs": "grau_samanta", "cantitate_kg": "800"}).status_code == 201
    s = client.get("/api/magazie/situatie?an=2029").json()
    g = next(p for p in s["produse"] if p["produs"] == "grau")
    sam = next(p for p in s["produse"] if p["produs"] == "grau_samanta")
    assert sam["intrari"] == 800 and sam["ramas"] == 800
    assert g["intrari"] == 10000 and g["vandut_kg"] == 3000 and g["vandut_lei"] == 3300
    # arenda și vânzările pleacă direct din câmp: NU scad din magazie, dar intră în totalul recoltat
    # total recoltat grâu = magazie 10.000 + sămânță 800 + arendă 500 + vândut 3.000
    assert g["arenda"] == 500 and g["intrat_samanta"] == 800 and g["ramas"] == 10000
    assert g["recoltat_total"] == 14300
    assert g["arenda_ramasa"] >= 700   # include și arendașii din celelalte teste
    # anul următor pornește de la zero (ce rămâne merge la animale)
    g30 = next(p for p in client.get("/api/magazie/situatie?an=2030").json()["produse"] if p["produs"] == "grau")
    assert g30["intrari"] == 0 and g30["ramas"] == 0

    # ștergere -> coș -> restaurare
    assert client.delete(f"/api/magazie/miscari/{v['id']}").status_code == 200
    cos = client.get("/api/cos").json()
    intrare = next(c for c in cos if c["tip"] == "miscare_magazie")
    assert "Vânzare" in intrare["descriere"]
    assert client.post(f"/api/cos/{intrare['id']}/restaurare").status_code == 200
    assert len(client.get("/api/magazie/miscari?an=2029").json()) == 3

    # raportul sezonului include magazia
    sz = client.get("/api/statistici/sezon?an=2029").json()
    assert sz["magazie"]["total_vanzari_lei"] == 3300 and sz["plati"]["platit_kg"] >= 500
    client.delete(f"/api/arendasi/{om['id']}")


def test_cos_dosar_complet(client):
    om = client.post("/api/arendasi", json={"nume_complet": "Cos Test", "cnp": cnp_valid("190010112399"), "terenuri": [
        {"tarlaua": "9", "parcela": "9", "suprafata_ha": "1,5"}]}).json()
    client.post(f"/api/arendasi/{om['id']}/plati", json={"cantitate_kg": 100, "anul_agricol": 2027})
    client.post(f"/api/arendasi/{om['id']}/preferinte", json={"anul_agricol": 2027, "tip_cereala": "porumb"})
    assert client.delete(f"/api/arendasi/{om['id']}").status_code == 200
    assert client.get(f"/api/arendasi/{om['id']}").status_code == 404
    intrare = next(c for c in client.get("/api/cos").json() if c["tip"] == "arendas" and "Cos Test" in c["descriere"])
    # între timp altcineva primește același CNP -> restaurarea e refuzată cu mesaj clar
    alt = client.post("/api/arendasi", json={"nume_complet": "Alt Om", "cnp": om["cnp"]}).json()
    r = client.post(f"/api/cos/{intrare['id']}/restaurare")
    assert r.status_code == 409 and "Alt Om" in r.json()["detail"]
    client.delete(f"/api/arendasi/{alt['id']}")
    r = client.post(f"/api/cos/{intrare['id']}/restaurare")
    assert r.status_code == 200
    om_id = r.json()["arendas_id"]
    d = client.get(f"/api/arendasi/{om_id}").json()
    assert d["suprafata_totala"] == 1.5 and len(d["plati"]) == 1 and d["preferinte"][0]["tip_cereala"] == "porumb"
    # teren șters și restaurat
    t = d["terenuri"][0]["id"]
    client.delete(f"/api/terenuri/{t}")
    it = next(c for c in client.get("/api/cos").json() if c["tip"] == "teren")
    assert client.post(f"/api/cos/{it['id']}/restaurare").json()["arendas_id"] == om_id
    assert client.get(f"/api/arendasi/{om_id}").json()["suprafata_totala"] == 1.5
    client.delete(f"/api/arendasi/{om_id}")


def test_comparatie_ani(client):
    om = client.post("/api/arendasi", json={"nume_complet": "Comparatie Test", "terenuri": [
        {"tarlaua": "3", "parcela": "3", "suprafata_ha": 1}]}).json()
    client.post(f"/api/arendasi/{om['id']}/preferinte", json={"anul_agricol": 2026, "tip_cereala": "grau"})
    client.post(f"/api/arendasi/{om['id']}/preferinte", json={"anul_agricol": 2027, "tip_cereala": "bani"})
    c = client.get("/api/statistici/comparatie?a=2026&b=2027").json()
    assert any(s["nume"] == "Comparatie Test" and s["de_la"] == "grau" and s["la"] == "bani" for s in c["schimbari_cereala"])
    assert "Comparatie Test" in c["b"]["adaugati_lista"]          # creat azi -> intră în anul agricol 2027
    assert c["b"]["adaugati"] >= 1 and "preferinte" in c["a"]
    client.delete(f"/api/arendasi/{om['id']}")


def test_preferinta_se_pastreaza_din_anul_anterior(client):
    om = client.post("/api/arendasi", json={"nume_complet": "Preferinta Mostenita", "terenuri": [
        {"tarlaua": "4", "parcela": "4", "suprafata_ha": 1}]}).json()
    client.post(f"/api/arendasi/{om['id']}/preferinte", json={"anul_agricol": 2026, "tip_cereala": "porumb"})
    from services.calcule import preferinta_pentru_an
    import models
    from database import SessionLocal
    with SessionLocal() as db:
        prefs = db.get(models.Arendas, om["id"]).preferinte
        assert preferinta_pentru_an(prefs, 2026) == ("porumb", 2026)
        assert preferinta_pentru_an(prefs, 2028) == ("porumb", 2026)   # nimic ales pentru 2028 -> rămâne porumb
        assert preferinta_pentru_an(prefs, 2025) == ("grau", None)     # înainte de prima alegere -> grâu
    # borderoul pe 2027 îl pune la porumb, nu la grâu
    wb = openpyxl.load_workbook(io.BytesIO(client.get("/api/rapoarte/borderou?an=2027").content))
    assert any(r[1] == "Preferinta Mostenita" for r in wb["Porumb 2027"].iter_rows(min_row=6, values_only=True))
    client.delete(f"/api/arendasi/{om['id']}")


def test_plata_veche_fara_produs_se_poate_corecta(client):
    from decimal import Decimal as D
    om = client.post("/api/arendasi", json={"nume_complet": "Plata Veche", "terenuri": [
        {"tarlaua": "6", "parcela": "6", "suprafata_ha": 1}]}).json()
    client.post(f"/api/arendasi/{om['id']}/preferinte", json={"anul_agricol": 2031, "tip_cereala": "porumb"})
    # două plăți ca în versiunea veche a site-ului: produsul nu era trimis, baza punea automat „grau”
    with SessionLocal() as db:
        db.add_all([models.Plata(arendas_id=om["id"], anul_agricol=2031, cantitate_kg=D("400"), produs=None),
                    models.Plata(arendas_id=om["id"], anul_agricol=2031, cantitate_kg=D("191"), produs=None)])
        db.commit()
    plati = client.get(f"/api/arendasi/{om['id']}").json()["plati"]
    assert [p["produs"] for p in plati] == ["grau", "grau"]
    assert [p["produs_confirmat"] for p in plati] == [False, False]   # -> marcate „de verificat” (alegerea e porumb)
    # corectare: prima a fost grâu, a doua porumb
    d = client.patch(f"/api/plati/{plati[0]['id']}", json={"produs": "grau"}).json()
    d = client.patch(f"/api/plati/{plati[1]['id']}", json={"produs": "porumb"}).json()
    assert sorted(p["produs"] for p in d["plati"]) == ["grau", "porumb"]
    assert all(p["produs_confirmat"] for p in d["plati"])
    s = {p["produs"]: p["arenda"] for p in client.get("/api/magazie/situatie?an=2031").json()["produse"]}
    assert s["grau"] == 400 and s["porumb"] == 191
    assert client.patch(f"/api/plati/{plati[0]['id']}", json={"produs": "bani"}).status_code == 400
    client.delete(f"/api/arendasi/{om['id']}")
