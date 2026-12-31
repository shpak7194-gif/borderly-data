import unittest
from datetime import date
from travel_compare import classify

class Audit(unittest.TestCase):
    def examine(self, rule=None, source=None, proposal=None):
        return classify(rule or {'requirement':'eta','maxStayDays':30},
            {'status':'visa free','days':30},proposal or {'status':'eta','days':30},
            dict({'url':'https://example.org','lastVerified':'2026-10-22'},**(source or {})),date(2026,12,31))
    def test_compare(self):
        self.assertEqual(self.examine(),('category','proposal'))
        self.assertEqual(self.examine({'requirement':'visa-free'}),('category-only','current'))
        self.assertEqual(self.examine({'requirement':'visa-free'},proposal={'status':'visa free','days':60})[1],'insufficient-days')
        self.assertEqual(self.examine({'requirement':'eta','maxStayDays':90})[1],'neither-or-ambiguous')
    def test_reject(self):
        for src,why in [({'lastVerified':'2026-08-25'},'stale'),({'conflict':True},'source-conflict'),
                        ({'portalOnly':True},'unverifiable'),({'unverifiable':True},'unverifiable'),
                        ({'url':'http://example.org'},'insecure-source')]:
            self.assertEqual(self.examine(source=src),(why,why))
        self.assertEqual(self.examine({'requirement':'unconfirmed'})[1],'unconfirmed')
        self.assertEqual(self.examine({'requirement':'eta','validUntil':'2026-12-31'})[1],'expiry-review')
        with self.assertRaises(ValueError):self.examine(source={'lastVerified':'2027-01-01'})
        with self.assertRaises(KeyError):self.examine({'requirement':'other'})
if __name__=='__main__':unittest.main()
