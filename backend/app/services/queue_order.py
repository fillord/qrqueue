from sqlalchemy import func

from app.models.ticket import Ticket


def waiting_order():
    return (Ticket.priority.desc(), func.coalesce(Ticket.transferred_at, Ticket.created_at),
            Ticket.created_at, Ticket.number, Ticket.id)
