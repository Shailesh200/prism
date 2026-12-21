<?php

namespace Shop\Services;

use Shop\Models\Order;
use Psr\Log\LoggerInterface;

class Checkout
{
    public function run(): int
    {
        return (new Pricing())->price((new Order())->amount());
    }

    private function hidden(): void {}
}
