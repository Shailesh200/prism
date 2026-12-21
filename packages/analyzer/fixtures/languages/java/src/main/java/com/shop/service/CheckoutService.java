package com.shop.service;

import com.shop.model.Order;
import java.util.List;

public class CheckoutService {
  private final PriceCalc calc = new PriceCalc();

  public int checkout() {
    return calc.price(new Order().amount());
  }
}
