pub struct Order {
    pub amount: u32,
}

pub fn total(order: &Order) -> u32 {
    order.amount
}
