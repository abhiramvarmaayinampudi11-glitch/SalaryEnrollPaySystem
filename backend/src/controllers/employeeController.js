/**
 * Employee Controller
 * Manages Employee enrollment, profile retrieval, updates, and salary structures.
 * Supports both MongoDB (live) and In-Memory fallback (offline/mock) modes.
 */

const Employee = require('../models/Employee');
const SalaryStructure = require('../models/SalaryStructure');
const inMemoryStore = require('../services/inMemoryStore');
const { isDbConnected } = require('../config/database');
const { sendErrorResponse } = require('../middleware/errorHandler');

function computeNominalGross(structure) {
  return (
    (Number(structure.basic) || 0) +
    (Number(structure.da) || 0) +
    (Number(structure.hra) || 0) +
    (Number(structure.conveyance) || 0) +
    (Number(structure.specialAllowance) || 0) +
    (Number(structure.otherAllowances) || 0)
  );
}

/**
 * POST /api/employees
 * Creates a new employee with an optional initial salary structure.
 */
async function createEmployee(req, res, next) {
  try {
    const {
      employeeId,
      firstName,
      lastName,
      email,
      department,
      designation,
      joiningDate,
      pfEligible,
      capPfAtWageCeiling,
      esicEligible,
      hasDisability,
      stateForPt,
      pan,
      uan,
      esicIpNumber,
      salaryStructure
    } = req.body;

    const normalizedEmployeeId = employeeId.toUpperCase().trim();
    const normalizedEmail = email.toLowerCase().trim();

    if (isDbConnected()) {
      const existing = await Employee.findOne({
        $or: [{ employeeId: normalizedEmployeeId }, { email: normalizedEmail }]
      });
      if (existing) {
        return sendErrorResponse(res, req, {
          status: 409,
          code: 'DUPLICATE_ENTITY',
          message: 'An employee with this Employee ID or Email already exists.'
        });
      }

      const employee = await Employee.create({
        employeeId: normalizedEmployeeId,
        firstName,
        lastName,
        email: normalizedEmail,
        department,
        designation,
        joiningDate,
        pfEligible,
        capPfAtWageCeiling,
        esicEligible,
        hasDisability,
        stateForPt,
        pan,
        uan,
        esicIpNumber
      });

      let structure = null;
      if (salaryStructure && salaryStructure.basic !== undefined) {
        structure = await SalaryStructure.create({
          employee: employee._id,
          employeeId: normalizedEmployeeId,
          basic: salaryStructure.basic,
          da: salaryStructure.da || 0,
          hra: salaryStructure.hra || 0,
          conveyance: salaryStructure.conveyance || 0,
          specialAllowance: salaryStructure.specialAllowance || 0,
          otherAllowances: salaryStructure.otherAllowances || 0
        });
      }

      return res.status(201).json({
        success: true,
        message: 'Employee enrolled successfully.',
        data: {
          employee,
          salaryStructure: structure
        }
      });
    }

    // In-Memory Fallback
    const existingMem =
      inMemoryStore.findEmployee({ employeeId: normalizedEmployeeId }) ||
      inMemoryStore.findEmployee({ email: normalizedEmail });
    if (existingMem) {
      return sendErrorResponse(res, req, {
        status: 409,
        code: 'DUPLICATE_ENTITY',
        message: 'An employee with this Employee ID or Email already exists.'
      });
    }

    const employee = inMemoryStore.createEmployee({
      employeeId: normalizedEmployeeId,
      firstName,
      lastName,
      email: normalizedEmail,
      department,
      designation,
      joiningDate,
      pfEligible,
      capPfAtWageCeiling,
      esicEligible,
      hasDisability,
      stateForPt,
      pan,
      uan,
      esicIpNumber
    });

    let structure = null;
    if (salaryStructure && salaryStructure.basic !== undefined) {
      structure = inMemoryStore.saveSalaryStructure({
        employeeId: normalizedEmployeeId,
        basic: salaryStructure.basic,
        da: salaryStructure.da || 0,
        hra: salaryStructure.hra || 0,
        conveyance: salaryStructure.conveyance || 0,
        specialAllowance: salaryStructure.specialAllowance || 0,
        otherAllowances: salaryStructure.otherAllowances || 0,
        nominalGrossFixed: computeNominalGross(salaryStructure)
      });
    }

    return res.status(201).json({
      success: true,
      message: 'Employee enrolled successfully (In-Memory mode).',
      data: {
        employee,
        salaryStructure: structure
      }
    });
  } catch (error) {
    return next(error);
  }
}

/**
 * GET /api/employees
 * Retrieves all employees with their active salary structures.
 * Supports optional ?department=, ?isActive=true|false, ?search=, ?page=&limit=
 */
async function getAllEmployees(req, res, next) {
  try {
    const { department, isActive, search, page, limit } = req.query;

    const usePagination = page !== undefined || limit !== undefined;
    const pageNum = page !== undefined ? Number(page) : 1;
    const limitNum = limit !== undefined ? Number(limit) : 50;

    if (isDbConnected()) {
      const filter = {};
      if (department) filter.department = new RegExp(`^${department.trim().replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}$`, 'i');
      if (isActive !== undefined) filter.isActive = isActive === 'true';
      if (search && search.trim()) {
        const regex = new RegExp(search.trim().replace(/[.*+?^${}()|[\]\\]/g, '\\$&'), 'i');
        filter.$or = [
          { employeeId: regex },
          { firstName: regex },
          { lastName: regex },
          { email: regex },
          { designation: regex }
        ];
      }

      const total = await Employee.countDocuments(filter);
      let query = Employee.find(filter).sort({ createdAt: -1 });
      if (usePagination) {
        query = query.skip((pageNum - 1) * limitNum).limit(limitNum);
      }

      const employees = await query.lean();
      const employeeIds = employees.map((e) => e.employeeId);
      const structures = await SalaryStructure.find({ employeeId: { $in: employeeIds }, isActive: true }).lean();

      const structureMap = new Map();
      structures.forEach((s) => structureMap.set(s.employeeId, s));

      const enriched = employees.map((e) => ({
        ...e,
        salaryStructure: structureMap.get(e.employeeId) || null
      }));

      return res.status(200).json({
        success: true,
        count: enriched.length,
        total,
        ...(usePagination ? { pagination: { page: pageNum, limit: limitNum, totalPages: Math.ceil(total / limitNum) } } : {}),
        data: enriched
      });
    }

    // In-Memory Fallback
    let employees = inMemoryStore.findAllEmployees();
    if (department) {
      employees = employees.filter((e) => (e.department || '').toLowerCase() === department.trim().toLowerCase());
    }
    if (isActive !== undefined) {
      const activeBool = isActive === 'true';
      employees = employees.filter((e) => e.isActive === activeBool);
    }
    if (search && search.trim()) {
      const term = search.trim().toLowerCase();
      employees = employees.filter((e) =>
        [e.employeeId, e.firstName, e.lastName, e.email, e.designation]
          .filter(Boolean)
          .some((val) => String(val).toLowerCase().includes(term))
      );
    }

    const total = employees.length;
    if (usePagination) {
      const start = (pageNum - 1) * limitNum;
      employees = employees.slice(start, start + limitNum);
    }

    const enriched = employees.map((e) => ({
      ...e,
      salaryStructure: inMemoryStore.findSalaryStructure(e.employeeId)
    }));

    return res.status(200).json({
      success: true,
      count: enriched.length,
      total,
      ...(usePagination ? { pagination: { page: pageNum, limit: limitNum, totalPages: Math.ceil(total / limitNum) } } : {}),
      data: enriched
    });
  } catch (error) {
    return next(error);
  }
}

/**
 * GET /api/employees/:id
 * Retrieves a single employee by Employee ID or Mongo ObjectId.
 */
async function getEmployeeById(req, res, next) {
  try {
    const { id } = req.params;
    const searchId = id.toUpperCase().trim();

    if (isDbConnected()) {
      let employee = await Employee.findOne({ employeeId: searchId }).lean();
      if (!employee && id.match(/^[0-9a-fA-F]{24}$/)) {
        employee = await Employee.findById(id).lean();
      }

      if (!employee) {
        return sendErrorResponse(res, req, {
          status: 404,
          code: 'NOT_FOUND',
          message: `Employee not found with ID: ${id}`
        });
      }

      const salaryStructure = await SalaryStructure.findOne({ employeeId: employee.employeeId, isActive: true }).lean();

      return res.status(200).json({
        success: true,
        data: {
          ...employee,
          salaryStructure: salaryStructure || null
        }
      });
    }

    // In-Memory Fallback
    const employee =
      inMemoryStore.findEmployee({ employeeId: searchId }) ||
      inMemoryStore.findAllEmployees().find((e) => e._id === id) ||
      null;
    if (!employee) {
      return sendErrorResponse(res, req, {
        status: 404,
        code: 'NOT_FOUND',
        message: `Employee not found with ID: ${id}`
      });
    }

    const salaryStructure = inMemoryStore.findSalaryStructure(employee.employeeId);

    return res.status(200).json({
      success: true,
      data: {
        ...employee,
        salaryStructure: salaryStructure || null
      }
    });
  } catch (error) {
    return next(error);
  }
}

/**
 * PUT /api/employees/:id
 * Updates an employee's profile and/or salary structure.
 */
async function updateEmployee(req, res, next) {
  try {
    const { id } = req.params;
    const updates = req.body || {};
    const searchId = id.toUpperCase().trim();

    if (isDbConnected()) {
      let employee = await Employee.findOne({ employeeId: searchId });
      if (!employee && id.match(/^[0-9a-fA-F]{24}$/)) {
        employee = await Employee.findById(id);
      }

      if (!employee) {
        return sendErrorResponse(res, req, {
          status: 404,
          code: 'NOT_FOUND',
          message: `Employee not found with ID: ${id}`
        });
      }

      const allowedFields = [
        'firstName', 'lastName', 'email', 'department', 'designation', 'joiningDate',
        'pfEligible', 'capPfAtWageCeiling', 'esicEligible', 'hasDisability',
        'stateForPt', 'pan', 'uan', 'esicIpNumber', 'isActive'
      ];
      allowedFields.forEach((field) => {
        if (updates[field] !== undefined) {
          employee[field] = field === 'email' ? String(updates[field]).toLowerCase().trim() : updates[field];
        }
      });
      await employee.save();

      let structure = await SalaryStructure.findOne({ employeeId: employee.employeeId, isActive: true });
      if (updates.salaryStructure && updates.salaryStructure.basic !== undefined) {
        structure = await SalaryStructure.findOneAndUpdate(
          { employeeId: employee.employeeId },
          {
            employee: employee._id,
            employeeId: employee.employeeId,
            basic: updates.salaryStructure.basic,
            da: updates.salaryStructure.da || 0,
            hra: updates.salaryStructure.hra || 0,
            conveyance: updates.salaryStructure.conveyance || 0,
            specialAllowance: updates.salaryStructure.specialAllowance || 0,
            otherAllowances: updates.salaryStructure.otherAllowances || 0,
            isActive: true
          },
          { new: true, upsert: true }
        );
      }

      return res.status(200).json({
        success: true,
        message: 'Employee updated successfully.',
        data: {
          employee,
          salaryStructure: structure || null
        }
      });
    }

    // In-Memory Fallback
    const employee = inMemoryStore.findEmployee({ employeeId: searchId });
    if (!employee) {
      return sendErrorResponse(res, req, {
        status: 404,
        code: 'NOT_FOUND',
        message: `Employee not found with ID: ${id}`
      });
    }

    const { employeeId: _ignoredId, salaryStructure: incomingStructure, ...profileUpdates } = updates;
    const updatedEmp = inMemoryStore.updateEmployee(employee.employeeId, profileUpdates);

    let structure = inMemoryStore.findSalaryStructure(employee.employeeId);
    if (incomingStructure && incomingStructure.basic !== undefined) {
      structure = inMemoryStore.saveSalaryStructure({
        employeeId: employee.employeeId,
        basic: incomingStructure.basic,
        da: incomingStructure.da || 0,
        hra: incomingStructure.hra || 0,
        conveyance: incomingStructure.conveyance || 0,
        specialAllowance: incomingStructure.specialAllowance || 0,
        otherAllowances: incomingStructure.otherAllowances || 0,
        nominalGrossFixed: computeNominalGross(incomingStructure)
      });
    }

    return res.status(200).json({
      success: true,
      message: 'Employee updated successfully (In-Memory mode).',
      data: {
        employee: updatedEmp,
        salaryStructure: structure || null
      }
    });
  } catch (error) {
    return next(error);
  }
}

/**
 * DELETE /api/employees/:id
 * Deactivates or removes an employee.
 */
async function deleteEmployee(req, res, next) {
  try {
    const { id } = req.params;
    const searchId = id.toUpperCase().trim();

    if (isDbConnected()) {
      const employee = await Employee.findOneAndDelete({ employeeId: searchId });
      if (!employee) {
        return sendErrorResponse(res, req, {
          status: 404,
          code: 'NOT_FOUND',
          message: `Employee not found with ID: ${id}`
        });
      }
      await SalaryStructure.deleteMany({ employeeId: searchId });

      return res.status(200).json({
        success: true,
        message: `Employee ${searchId} and associated structures removed successfully.`
      });
    }

    const deleted = inMemoryStore.deleteEmployee(searchId);
    if (!deleted) {
      return sendErrorResponse(res, req, {
        status: 404,
        code: 'NOT_FOUND',
        message: `Employee not found with ID: ${id}`
      });
    }

    return res.status(200).json({
      success: true,
      message: `Employee ${searchId} removed successfully (In-Memory mode).`
    });
  } catch (error) {
    return next(error);
  }
}

module.exports = {
  createEmployee,
  getAllEmployees,
  getEmployeeById,
  updateEmployee,
  deleteEmployee
};
