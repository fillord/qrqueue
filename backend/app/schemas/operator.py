import uuid
from datetime import datetime
from typing import Literal

from pydantic import AliasChoices, BaseModel, Field

from app.models.enums import CabinetStatus, QueueStatus
from app.schemas.public import TicketSummaryOut


class OperatorTicketOut(TicketSummaryOut):
    called_at: datetime | None = None
    call_count: int = 0


class OperatorQueueOut(BaseModel):
    brand_color: str | None = None
    logo_url: str | None = None
    hr_enabled: bool | None = None
    queue_id: uuid.UUID
    queue_status: QueueStatus
    cabinet_status: CabinetStatus
    current_ticket: OperatorTicketOut | None
    waiting: list[OperatorTicketOut]
    waiting_count: int
    no_show: list[OperatorTicketOut]


class QueueSummaryOut(BaseModel):
    waiting_count: int = 0
    id: uuid.UUID
    name: str
    status: QueueStatus

    model_config = {"from_attributes": True}


class TransferRequest(BaseModel):
    target_queue_id: uuid.UUID = Field(validation_alias=AliasChoices("target_queue_id", "queue_id"))
    placement: Literal["front", "end"] = "front"


class PauseRequest(BaseModel):
    reason: str | None = None
