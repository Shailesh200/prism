module Billing
  class Invoice
    def total
      Tax::Rate.new.apply(10)
    end
  end
end
