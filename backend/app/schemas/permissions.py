from typing import Annotated, Literal
from pydantic import AfterValidator, Field

AdminModule = Literal["attendance", "tv", "queues"]


def unique_modules(value):
    if len(value) != len(set(value)):
        raise ValueError("Duplicate administrator modules")
    return value


AdminModules = Annotated[list[AdminModule], Field(max_length=3), AfterValidator(unique_modules)]
