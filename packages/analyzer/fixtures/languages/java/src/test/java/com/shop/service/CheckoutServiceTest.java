package com.shop.service;

import org.junit.jupiter.api.Test;

class CheckoutServiceTest {
  @Test
  void checksOut() {
    new CheckoutService().checkout();
  }
}
