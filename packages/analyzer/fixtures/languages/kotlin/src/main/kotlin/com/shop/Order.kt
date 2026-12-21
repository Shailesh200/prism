package com.shop

data class Order(val amount: Int)

fun total(order: Order): Int = order.amount

internal fun hidden() = 0
