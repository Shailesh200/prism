from shop.service import checkout


def test_checkout(amount):
    assert checkout(amount) == "3.00"
