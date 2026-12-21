class Order:
    def __init__(self, amount):
        self.amount = amount


def total(order):
    return order.amount


def _internal():
    return 0
