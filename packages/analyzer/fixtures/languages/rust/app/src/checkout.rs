use shop_core::models::Order;
use std::fmt;

pub fn run() -> u32 {
    shop_core::models::total(&Order { amount: 1 })
}
