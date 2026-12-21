<?php

namespace Shop\Tests\Services;

use PHPUnit\Framework\TestCase;
use Shop\Services\Checkout;

class CheckoutTest extends TestCase
{
    public function testRun(): void
    {
        $this->assertSame(1, (new Checkout())->run());
    }
}
