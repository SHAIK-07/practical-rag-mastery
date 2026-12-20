from dataclasses import dataclass
from typing import Literal, Optional


@dataclass(frozen=True)
class User:
    user_id: str
    role: Literal["taxpayer", "ca_advisor", "admin"]
    pan: Optional[str] = None


def can_see(user: User, metadata: dict) -> bool:
    level = metadata.get("access_level")
    if user.role == "admin" or level == "public":
        return True
    if level == "ca_advisor":
        return user.role == "ca_advisor"
    if level == "user_private":
        return user.role == "taxpayer" and user.pan is not None and metadata.get("owner_id") == user.pan
    return False                       # unknown access level: deny by default


def chroma_filter(user: User):
    if user.role == "admin":
        return None
    if user.role == "ca_advisor":
        return {"access_level": {"$in": ["public", "ca_advisor"]}}
    if user.pan:
        return {"$or": [{"access_level": "public"},
                        {"$and": [{"access_level": "user_private"}, {"owner_id": user.pan}]}]}
    return {"access_level": "public"}
