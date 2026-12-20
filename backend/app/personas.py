"""Test users (no passwords): the same four as notebook 09's leak test."""
from tax_rag.rbac import User

PERSONAS = {
    "asha": {"user": User("asha", "taxpayer", pan="DCVPP1790M"),
             "label": "Asha · taxpayer", "about": "Public docs + her own ITR (owns golden G12's return)"},
    "ravi": {"user": User("ravi", "taxpayer", pan="EURFP1354A"),
             "label": "Ravi · taxpayer", "about": "Public docs + his own return only"},
    "meera": {"user": User("meera", "ca_advisor"),
              "label": "Meera · CA advisor", "about": "Public docs + CA-only guidance notes (golden G11)"},
    "root": {"user": User("root", "admin"),
             "label": "Root · admin", "about": "Everything, including every private return"},
}


def user_for(persona):
    return PERSONAS.get(persona, PERSONAS["asha"])["user"]


def persona_list():
    return [{"id": key, "label": p["label"], "about": p["about"], "role": p["user"].role, "pan": p["user"].pan}
            for key, p in PERSONAS.items()]
