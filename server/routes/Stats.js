const express = require('express');
const router = express.Router();
const Customer = require('../models/customers'); // Assuming you have a Customer model
const Plan = require('../models/plan');         // Assuming you have a Plan model
const Invoice = require('../models/Invoice');   // Assuming you have an Invoice model

// Route to fetch dashboard stats
router.get('/', async (req, res) => {
    try {
        // Fetch total customers
        const totalCustomers = await Customer.countDocuments({ tenantId: req.tenantId });

        // Fetch active plans (Assuming 'active' is a boolean field in the Plan schema)
        const totalPlans = await Plan.countDocuments({ tenantId: req.tenantId });

        // Fetch pending invoices (Assuming 'status' field with 'pending' value in Invoice schema)
        const pendingInvoices = await Invoice.countDocuments({
            tenantId: req.tenantId,
            status: { $in: ['issued', 'partially_paid', 'overdue'] },
        });

        // Return stats as JSON
        res.json({
            totalCustomers,
            activePlans: totalPlans,
            pendingInvoices
        });
    } catch (err) {
        res.status(500).json({ message: 'Error fetching stats: ' + err.message });
    }
});

// Read-only tenant dashboard summaries
router.get('/billing-overview', async (req,res)=>{
    try {
        const {dashboardBillingOverview}=require('../services/dashboardBillingOverview');
        res.set('Cache-Control','no-store').json(await dashboardBillingOverview({tenantId:req.tenantId,duePage:req.query.duePage,expiredPage:req.query.expiredPage}));
    } catch(err){res.status(err.statusCode||503).json({message:err.statusCode?err.message:'Billing overview unavailable'});}
});
router.post('/session-customers',async(req,res)=>{
    try {
        const {dashboardSessionCustomers}=require('../services/dashboardSessionCustomers');
        res.set('Cache-Control','no-store').json(await dashboardSessionCustomers(req.tenantId,req.body?.sessions));
    } catch(err){res.status(err.statusCode||503).json({message:err.statusCode?err.message:'Customer identity lookup unavailable'});}
});
module.exports = router;
