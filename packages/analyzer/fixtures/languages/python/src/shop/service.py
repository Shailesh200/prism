import os
from .models import Order, total
from shop import util


def checkout(amount):
    return util.fmt(total(Order(amount)))
