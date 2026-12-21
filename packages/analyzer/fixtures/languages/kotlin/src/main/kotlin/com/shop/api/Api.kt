package com.shop.api

import com.shop.Order
import com.shop.total

class Api {
    fun run(): Int = total(Order(1))
}
