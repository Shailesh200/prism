use shop_core::models::{total, Order};

#[test]
fn totals() {
    assert_eq!(total(&Order { amount: 2 }), 2);
}
